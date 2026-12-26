//! Desktop shell: runs the bundled Python server and shows its screens in a window.
//! The page is given no Tauri commands; everything native happens here.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::{Update, UpdaterExt};

// Fixed on purpose: the screens keep preferences per address, so another port would lose them.
const PORT: u16 = 8765;
const START_TIMEOUT: Duration = Duration::from_secs(60);
const APP_NAME: &str = "Hercules Analytics";
const UPDATE_EVERY: Duration = Duration::from_secs(24 * 60 * 60);
const DATA_IN_USE: &str = "Your data is in use by another copy of Hercules Analytics. Close it and try again.";

struct Server {
    child: Child,
    #[cfg(windows)]
    _job: win32job::Job, // closing it ends the server and its MT5 workers, even if this app crashes
}

#[derive(Default)]
struct Shell {
    server: Mutex<Option<Server>>,
    busy: Mutex<()>, // one start, stop or data operation at a time
    windows: AtomicUsize,
    update: Mutex<Option<(Update, Vec<u8>)>>, // downloaded, installed on quit
}

fn data_dir(app: &AppHandle) -> PathBuf {
    // Not "Hercules Analytics": that is the install folder and the location older versions used.
    let base = app.path().local_data_dir().expect("no local data folder");
    base.join("HerculesAnalyticsData")
}

fn log_dir(app: &AppHandle) -> PathBuf {
    let dir = app.path().app_log_dir().expect("no log folder");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn python(app: &AppHandle) -> Command {
    let resources = app.path().resource_dir().expect("no resource folder");
    let mut command = Command::new(resources.join("python").join("python.exe"));
    command
        .args(["-B", "-m", "hercules_analytics"])
        .env("HERCULES_ANALYTICS_STATE_DIR", data_dir(app));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    command
}

fn log_file(app: &AppHandle) -> Stdio {
    let path = log_dir(app).join("server.log");
    if fs::metadata(&path).map(|meta| meta.len() > 1_000_000).unwrap_or(false) {
        let _ = fs::remove_file(&path);
    }
    OpenOptions::new().create(true).append(true).open(path).map(File::into).unwrap_or_else(|_| Stdio::null())
}

fn healthy(instance: &str) -> bool {
    let address = SocketAddr::from(([127, 0, 0, 1], PORT));
    let Ok(mut stream) = TcpStream::connect_timeout(&address, Duration::from_millis(300)) else { return false };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let request = format!("GET /api/health HTTP/1.0\r\nHost: 127.0.0.1:{PORT}\r\n\r\n");
    let mut reply = String::new();
    stream.write_all(request.as_bytes()).is_ok() && stream.read_to_string(&mut reply).is_ok() && reply.contains(instance)
}

fn failure_message(code: Option<i32>) -> String {
    match code {
        Some(10) => DATA_IN_USE.into(),
        Some(11) => "The saved data could not be opened. You can restore a backup through Recovery options.".into(),
        Some(12) => format!("Another program is using port {PORT}. If Hercules Analytics is running from a terminal, close it."),
        _ => "Hercules Analytics could not start.".into(),
    }
}

/// Start the server and wait until it is our own server that answers.
fn start(app: &AppHandle) -> Result<(), String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
    let instance: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();

    let child = python(app)
        .args(["--port", &PORT.to_string(), "--stop-on-stdin-close"])
        .env("HERCULES_ANALYTICS_INSTANCE", &instance)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(log_file(app))
        .spawn()
        .map_err(|error| format!("The bundled Python could not run: {error}"))?;

    #[cfg(windows)]
    let server = {
        use std::os::windows::io::AsRawHandle;
        let job = win32job::Job::create().map_err(|error| error.to_string())?;
        let mut limits = job.query_extended_limit_info().map_err(|error| error.to_string())?;
        limits.limit_kill_on_job_close();
        job.set_extended_limit_info(&limits).map_err(|error| error.to_string())?;
        job.assign_process(child.as_raw_handle() as isize).map_err(|error| error.to_string())?;
        Server { child, _job: job }
    };
    #[cfg(not(windows))]
    let server = Server { child };

    let shell = app.state::<Arc<Shell>>();
    *shell.server.lock().unwrap() = Some(server);
    let began = Instant::now();
    while began.elapsed() < START_TIMEOUT {
        if let Some(server) = shell.server.lock().unwrap().as_mut() {
            if let Ok(Some(status)) = server.child.try_wait() {
                return Err(failure_message(status.code()));
            }
        }
        if healthy(&instance) {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    stop(app);
    Err("Hercules Analytics took too long to start.".into())
}

/// Ask the server to finish; end it if it does not within a few seconds.
fn stop(app: &AppHandle) {
    let shell = app.state::<Arc<Shell>>();
    let Some(mut server) = shell.server.lock().unwrap().take() else { return };
    drop(server.child.stdin.take());
    let began = Instant::now();
    while began.elapsed() < Duration::from_secs(5) {
        if !matches!(server.child.try_wait(), Ok(None)) {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = server.child.kill();
}

fn tell(app: &AppHandle, kind: MessageDialogKind, text: impl Into<String>) {
    app.dialog().message(text).title(APP_NAME).kind(kind).blocking_show();
}

fn confirm(app: &AppHandle, text: impl Into<String>, yes: &str, no: &str) -> bool {
    app.dialog()
        .message(text)
        .title(APP_NAME)
        .buttons(MessageDialogButtons::OkCancelCustom(yes.into(), no.into()))
        .blocking_show()
}

fn show_app(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.navigate(format!("http://127.0.0.1:{PORT}/").parse().unwrap());
    }
}

fn recovery_dialog(app: &AppHandle, text: &str, [first, second, back]: [&str; 3]) -> Option<String> {
    match app.dialog().message(text).title(APP_NAME)
        .buttons(MessageDialogButtons::YesNoCancelCustom(first.into(), second.into(), back.into()))
        .blocking_show_with_result()
    {
        MessageDialogResult::Custom(choice) => Some(choice),
        _ => None,
    }
}

fn retry_startup(app: &AppHandle, message: &str) -> bool {
    let option = if message == DATA_IN_USE { "Open log folder" } else { "Recovery options" };
    loop {
        match recovery_dialog(app, message, ["Try again", option, "Quit"]).as_deref() {
            Some("Try again") => return true,
            Some("Open log folder") => { open_logs(app); continue; }
            Some("Recovery options") => {}
            _ => return false,
        }
        match recovery_dialog(app, "Open the logs or recover your saved data.", ["Recover data", "Open log folder", "Back"]).as_deref() {
            Some("Open log folder") => open_logs(app),
            Some("Recover data") => {
                let choice = recovery_dialog(app, "Choose where to recover your data from.", ["Restore backup", "Import existing data", "Back"]);
                let action = match choice.as_deref() {
                    Some("Restore backup") => "restore",
                    Some("Import existing data") => "import",
                    _ => continue,
                };
                if let Some(result) = perform_data_action(app, action) {
                    let recovered = result.is_ok();
                    show_data_result(app, result);
                    if recovered {
                        return true;
                    }
                }
            }
            _ => {}
        }
    }
}

/// Start, offering another try on failure, and quit if the user declines.
fn start_or_quit(app: &AppHandle) {
    loop {
        match start(app) {
            Ok(()) => return show_app(app),
            Err(message) => {
                stop(app);
                if !retry_startup(app, &message) {
                    return app.exit(1);
                }
            }
        }
    }
}

fn watch(app: AppHandle) {
    loop {
        std::thread::sleep(Duration::from_secs(2));
        let shell = app.state::<Arc<Shell>>();
        let Ok(_busy) = shell.busy.try_lock() else { continue };
        let died = shell
            .server
            .lock()
            .unwrap()
            .as_mut()
            .is_some_and(|server| matches!(server.child.try_wait(), Ok(Some(_))));
        if died {
            stop(&app);
            if confirm(&app, "Hercules Analytics stopped unexpectedly.", "Restart", "Quit") {
                start_or_quit(&app);
            } else {
                app.exit(1);
            }
        }
    }
}

/// Run one of the server's offline commands and return its message on failure.
fn run_command(app: &AppHandle, flag: &str, path: &PathBuf) -> Result<(), String> {
    let output = python(app).arg(flag).arg(path).output().map_err(|error| error.to_string())?;
    if output.status.success() {
        return Ok(());
    }
    let text = String::from_utf8_lossy(&output.stderr);
    Err(text.trim().lines().last().unwrap_or("The operation failed.").to_string())
}

/// Run restore or import into an empty data folder, keeping the current one beside it.
fn replace_data(app: &AppHandle, flag: &str, source: &PathBuf) -> Result<Option<PathBuf>, String> {
    let data = data_dir(app);
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|time| time.as_secs()).unwrap_or(0);
    let aside = data.with_file_name(format!("HerculesAnalyticsData.previous-{stamp}"));
    let had_data = data.exists();
    if had_data {
        fs::rename(&data, &aside).map_err(|error| format!("The current data could not be set aside: {error}"))?;
    }
    if let Err(message) = run_command(app, flag, source) {
        let _ = fs::remove_dir_all(&data);
        if had_data {
            fs::rename(&aside, &data).map_err(|error| format!("{message}\nYour data is in {}: {error}", aside.display()))?;
        }
        return Err(message);
    }
    Ok(had_data.then_some(aside))
}

fn perform_data_action(app: &AppHandle, action: &str) -> Option<Result<String, String>> {
    let dialog = app.dialog().file();
    let chosen = match action {
        "backup" => dialog.set_file_name("hercules-backup.sqlite3").blocking_save_file(),
        "restore" => dialog.add_filter("Backup", &["sqlite3"]).blocking_pick_file(),
        "import" => dialog.set_title("Choose the old data folder").blocking_pick_folder(),
        _ => return None,
    };
    let path = chosen.and_then(|path| path.into_path().ok())?;
    if action != "backup"
        && !confirm(app, "This replaces the data shown in the app. Your current data is kept in a separate folder.", "Continue", "Cancel")
    {
        return None;
    }
    stop(app);
    Some(match action {
        "backup" => run_command(app, "--backup", &path).map(|()| "Backup saved.".to_string()),
        other => replace_data(app, if other == "restore" { "--restore" } else { "--import-from" }, &path).map(|kept| {
            let done = if other == "restore" { "Backup restored. Enter account passwords again." } else { "Data imported." };
            match kept {
                Some(folder) => format!("{done}\nThe previous data is in {}", folder.display()),
                None => done.to_string(),
            }
        }),
    })
}

fn show_data_result(app: &AppHandle, result: Result<String, String>) {
    match result {
        Ok(message) => tell(app, MessageDialogKind::Info, message),
        Err(message) => tell(app, MessageDialogKind::Error, message),
    }
}

fn data_action(app: AppHandle, action: &str) {
    let shell = app.state::<Arc<Shell>>().inner().clone();
    let Ok(_busy) = shell.busy.try_lock() else { return };
    let Some(result) = perform_data_action(&app, action) else { return };
    start_or_quit(&app);
    show_data_result(&app, result);
}

fn open_logs(app: &AppHandle) {
    if app.opener().open_path(log_dir(app).to_string_lossy(), None::<&str>).is_err() {
        tell(app, MessageDialogKind::Error, "Could not open the log folder.");
    }
}

/// Download a newer version if there is one. Its signature is verified as part of the download.
async fn fetch_update(app: &AppHandle) -> Result<Option<String>, tauri_plugin_updater::Error> {
    let shell = app.state::<Arc<Shell>>().inner().clone();
    if let Some((update, _)) = shell.update.lock().unwrap().as_ref() {
        return Ok(Some(update.version.clone()));
    }
    // Installing happens while quitting, so the installer must not reopen the app.
    let updater = app.updater_builder().restart_after_install(false).build()?;
    let Some(update) = updater.check().await? else { return Ok(None) };
    let bytes = update.download(|_, _| {}, || {}).await?;
    let version = update.version.clone();
    *shell.update.lock().unwrap() = Some((update, bytes));
    Ok(Some(version))
}

fn check_for_updates(app: AppHandle) {
    let text = match tauri::async_runtime::block_on(fetch_update(&app)) {
        Ok(Some(version)) => format!("Version {} is ready. It will be installed when you close the app.", shown(&version)),
        Ok(None) => "You have the latest version.".to_string(),
        Err(error) => {
            eprintln!("update check failed: {error}");
            "Couldn't check for updates. Please try again later.".to_string()
        }
    };
    tell(&app, MessageDialogKind::Info, text);
}

/// Versions are stored as 0.1.0+1, the form Tauri accepts, and shown as 0.1.0.1.
fn shown(version: &str) -> String {
    version.replace('+', ".")
}

fn is_app_url(url: &Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(PORT)
}

const DESKTOP_PREFIX: &str = "/__desktop/";

fn desktop_action(url: &Url) -> Option<&str> {
    if !is_app_url(url) || !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
        return None;
    }
    match url.path().strip_prefix(DESKTOP_PREFIX)? {
        action @ ("backup" | "restore" | "import" | "logs" | "check-updates" | "quit" | "browse-terminal") => Some(action),
        _ => None,
    }
}

fn open_outside(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "http" | "https") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

/// Let the person pick an MT5 folder and hand its path to the page that asked.
fn browse_terminal(app: &AppHandle, label: &str) {
    let mut dialog = app.dialog().file().set_title("Choose your MetaTrader 5 folder");
    if let Some(programs) = std::env::var_os("ProgramFiles") {
        dialog = dialog.set_directory(programs);
    }
    let Some(path) = dialog.blocking_pick_folder().and_then(|path| path.into_path().ok()) else { return };
    let Ok(detail) = serde_json::to_string(&path.to_string_lossy()) else { return };
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.eval(format!("window.dispatchEvent(new CustomEvent('hercules:folder', {{ detail: {detail} }}))"));
    }
}

/// App pages stay in app windows; anything else opens in the default browser.
fn open_window(app: &AppHandle, label: String, url: WebviewUrl) -> tauri::Result<()> {
    let navigation = app.clone();
    let requests = app.clone();
    let own = label.clone();
    let version = shown(&app.package_info().version.to_string());
    let version = serde_json::to_string(&version).expect("could not encode the app version");
    WebviewWindowBuilder::new(app, label, url)
        .title(APP_NAME)
        .inner_size(1280.0, 860.0)
        .min_inner_size(800.0, 600.0)
        .zoom_hotkeys_enabled(true)
        .initialization_script(format!("window.herculesDesktop = true; window.herculesDesktopVersion = {version};"))
        .on_navigation(move |url| {
            if is_app_url(url) && url.path().starts_with(DESKTOP_PREFIX) {
                if let Some(action) = desktop_action(url) {
                    let (app, label, action) = (navigation.clone(), own.clone(), action.to_string());
                    std::thread::spawn(move || match action.as_str() {
                        "backup" | "restore" | "import" => data_action(app, &action),
                        "logs" => open_logs(&app),
                        "check-updates" => check_for_updates(app),
                        "quit" => app.exit(0),
                        "browse-terminal" => browse_terminal(&app, &label),
                        _ => {}
                    });
                }
                return false;
            }
            // The loading page, blank frames and our own server stay inside.
            let inside = is_app_url(url) || matches!(url.scheme(), "tauri" | "about") || url.host_str() == Some("tauri.localhost");
            if !inside {
                open_outside(&navigation, url);
            }
            inside
        })
        .on_new_window(move |url, _features| {
            if is_app_url(&url) {
                if url.path().starts_with(DESKTOP_PREFIX) {
                    return NewWindowResponse::Deny;
                }
                let app = requests.clone();
                let number = app.state::<Arc<Shell>>().windows.fetch_add(1, Ordering::Relaxed);
                // Creating a window from inside this callback can deadlock on Windows.
                std::thread::spawn(move || {
                    let _ = open_window(&app, format!("page-{number}"), WebviewUrl::External(url));
                });
            } else {
                open_outside(&requests, &url);
            }
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

fn main() {
    let app = tauri::Builder::default()
        // Must be first: a second launch only brings the running window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Arc::new(Shell::default()))
        .setup(|app| {
            let handle = app.handle().clone();
            open_window(&handle, "main".into(), WebviewUrl::App("index.html".into()))?;
            // Quiet by design: being offline or having no release yet must never bother the user.
            let updates = handle.clone();
            std::thread::spawn(move || loop {
                if let Err(error) = tauri::async_runtime::block_on(fetch_update(&updates)) {
                    eprintln!("update check failed: {error}");
                }
                std::thread::sleep(UPDATE_EVERY);
            });
            std::thread::spawn(move || {
                {
                    let shell = handle.state::<Arc<Shell>>().inner().clone();
                    let _busy = shell.busy.lock().unwrap();
                    start_or_quit(&handle);
                }
                watch(handle);
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the main window quits, including any extra page windows.
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
        })
        .build(tauri::generate_context!())
        .expect("could not start the app");

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            stop(app);
            // The server is stopped, so none of the files being replaced are in use.
            let pending = app.state::<Arc<Shell>>().update.lock().unwrap().take();
            if let Some((update, bytes)) = pending {
                if let Err(error) = update.install(bytes) {
                    eprintln!("update install failed: {error}");
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_actions_use_only_exact_local_urls() {
        let local = format!("http://127.0.0.1:{PORT}{DESKTOP_PREFIX}");
        for action in ["backup", "restore", "import", "logs", "check-updates", "quit", "browse-terminal"] {
            assert_eq!(desktop_action(&Url::parse(&format!("{local}{action}")).unwrap()), Some(action));
        }
        for url in [
            format!("{local}restore?path=somewhere"),
            format!("{local}restore#selected"),
            format!("{local}restore/"),
            format!("{local}other"),
            format!("http://localhost:{PORT}{DESKTOP_PREFIX}restore"),
            format!("https://127.0.0.1:{PORT}{DESKTOP_PREFIX}restore"),
            format!("http://user@127.0.0.1:{PORT}{DESKTOP_PREFIX}restore"),
        ] {
            assert_eq!(desktop_action(&Url::parse(&url).unwrap()), None, "{url}");
        }
    }
}
