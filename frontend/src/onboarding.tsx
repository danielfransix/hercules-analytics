import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { nicknameFor } from "./nickname";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Info, Minus, Plus, RefreshCw } from "lucide-react";
import { accountApi, get, post, type Account, type SourceState } from "./api";
import { Button } from "./components/atoms/Button";
import { Combobox, type ComboboxOption } from "./components/molecules/Combobox";
import { Dropdown } from "./components/atoms/Dropdown";
import { Input } from "./components/atoms/Input";
import { OFFSETS, offsetLabel, timeZoneChoices } from "./timezoneOffsets";
import { displayZone } from "./displayZone";
import { Field, FieldGroup } from "./components/molecules/Field";

type Connection = {
  label: string;
  login: string;
  server: string;
  terminalPath: string;
  password: string;
  basis: "UTC" | "WALL_TIME";
  brokerZone: string;
  shift: string;
};

type VerifiedAccount = Pick<Account, "server" | "login" | "currency"> & { balance?: string };
type Stage = "entry" | "checking" | "confirmed" | "importing" | "ready" | "import-error";
type ConnectionError = { title: string; detail: string; field?: "password" | "terminalPath" };

const explanations: Record<string, string> = {
  terminalInvalid: "Enter the full path to the dedicated MT5 executable.",
  terminalOutsideAnalytics: "Choose terminal64.exe from your MT5 installation folder.",
  terminalMissing: "The selected MT5 executable could not be found.",
  terminalUnavailable: "The terminal could not be reached. Check that it is installed and try again.",
  terminalIdentityMismatch: "The running terminal is a different MT5 installation than the one selected. Close other MT5 windows, or select the terminal64.exe that is open.",
  accountUnavailable: "MT5 could not verify that account. Check the login, server, and password.",
  accountMismatch: "The terminal is connected to a different login or server.",
  sdkUnavailable: "The MT5 broker adapter is not installed.",
  loginFailed: "MT5 rejected the login. Check the server and password.",
  connectionFailed: "The dedicated terminal could not be reached.",
  workerTimeout: "The connection check timed out. Try again after checking the terminal.",
  nativeReadFailed: "MT5 could not complete the read. Check the connection and try again.",
  invalidRequest: "Check the account, terminal path, and clock settings.",
  windowTooLarge: "Select a smaller date range and retry the import.",
  batchLimitReached: "Some history was imported. Refresh to continue.",
  noAccountInTerminal: "This terminal is not signed in to an account. Open it, sign in, then detect again, or enter the account below.",
  terminalDisconnected: "The terminal is not connected to a broker. Open it, sign in, then detect again.",
  symbolUnknown: "That symbol is not available in this terminal. Pick another.",
  symbolNotTicking: "That symbol is not ticking right now. Pick one that is active.",
  offsetImplausible: "The symbol's time does not look like a valid broker clock. Pick another symbol or set the time zone yourself.",
  terminalNotConfigured: "Add a dedicated MT5 terminal before importing.",
};

export function connectionMessage(error: unknown, fallback = "The local server is unavailable. Try again."): string {
  const reason = error instanceof Error ? error.message : typeof error === "string" ? error : null;
  return reason ? explanations[reason] ?? reason : fallback;
}

function verificationError(failure: unknown): ConnectionError {
  if (failure instanceof RangeError) {
    return { title: "Invalid timezone", detail: "Enter a valid IANA timezone, such as UTC or Africa/Lagos." };
  }
  const reason = failure instanceof Error ? failure.message : "";
  const detail = connectionMessage(failure);
  if (reason === "loginFailed" || reason === "accountUnavailable") {
    return { title: "MT5 sign-in failed", detail, field: "password" };
  }
  if (reason.startsWith("terminal") && reason !== "terminalNotConfigured") {
    return { title: "MT5 terminal unavailable", detail, field: "terminalPath" };
  }
  return { title: "Connection failed", detail };
}

type DetectedAccount = { login: string; server: string; name: string; current: boolean };
// Brokers report unnamed accounts as "null" or "null null".
const cleanName = (name?: string | null) => (name ?? "").split(/\s+/).every((word) => !word || /^(null|none|undefined)$/i.test(word)) ? "" : (name ?? "").trim();

function startingForm(account?: Account): Connection {
  const policy = account?.clockPolicy;
  return {
    label: account?.label ?? "",
    login: account?.login ?? "",
    server: account?.server ?? "",
    terminalPath: account?.terminalPath ?? "",
    password: "",
    basis: policy?.basis ?? "UTC",
    brokerZone: policy?.basis === "WALL_TIME" ? policy.timezone : "",
    shift: policy?.basis === "WALL_TIME" ? String(policy.wall_shift_seconds) : "0",
  };
}

function payloadFor(form: Connection) {
  return {
    label: form.label.trim(),
    login: form.login.trim(),
    server: form.server.trim(),
    terminalPath: form.terminalPath.trim(),
    password: form.password,
    remember: true, // the password is always kept locally so refreshes need no re-entry
    clockPolicy: form.basis === "UTC" ? { basis: "UTC" } : {
      basis: "WALL_TIME", timezone: form.brokerZone.trim(), wall_shift_seconds: Number(form.shift),
    },
  };
}

function validateClock(values: ReturnType<typeof payloadFor>) {
  if (values.clockPolicy.basis === "WALL_TIME") new Intl.DateTimeFormat(undefined, { timeZone: values.clockPolicy.timezone });
}

const headings: Record<Exclude<Stage, "entry" | "checking">, string> = {
  confirmed: "Verify connection",
  importing: "Importing history",
  ready: "Account connected",
  "import-error": "Import history",
};

type Facts = [label: string, value: string | undefined][];

const columns = "grid min-w-0 items-start gap-(--space-section-half) lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]";
const detailsColumns = `${columns} border-t border-divider pt-(--space-section-half)`;
const sectionHeading = "text-xl leading-snug font-bold";
const fields = "grid items-start gap-x-5 gap-y-6 min-[640px]:grid-cols-2";
const actions = "flex flex-wrap items-center gap-3";

function FactRows({ facts }: { facts: Facts }) {
  return (
    <dl>
      {facts.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-center gap-4 border-b border-divider py-4 last:border-b-0">
          <dt className="text-xs font-semibold text-muted">{label}</dt>
          <dd className="font-bold tabular-nums [overflow-wrap:anywhere]">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

function FactSection({ title, facts, detail }: { title: string; facts?: Facts; detail?: string }) {
  return (
    <aside className="grid min-w-0 gap-(--space-item) border-t border-divider pt-(--space-section-half) lg:border-t-0 lg:border-l lg:pt-0 lg:pl-7">
      <h2 className={sectionHeading}>{title}</h2>
      {facts && <FactRows facts={facts} />}
      {detail && <p className="text-sm text-muted">{detail}</p>}
    </aside>
  );
}

function historyFacts(history: SourceState | undefined, timeZone: string): Facts {
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone });
  const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone });
  const ranges = history?.coveredRanges.map(({ from, to }) => date.formatRange(new Date(from), new Date(new Date(to).getTime() - 1)));
  return [
    ["Available history", ranges?.length ? ranges.join(", ") : undefined],
    ["Last successful sync", history?.lastSuccessAt ? time.format(new Date(history.lastSuccessAt)) : undefined],
  ];
}

type TerminalChoices = {
  terminals: { label: string; path: string }[];
  incomplete: boolean;
};

// The broker clock as one list value: o:<seconds> for UTC / a fixed offset, z:<IANA> for a region that follows daylight saving.
function brokerValue(form: Connection) {
  if (form.basis === "UTC") return "o:0";
  return !form.brokerZone || form.brokerZone === "UTC" ? `o:${Number(form.shift) || 0}` : `z:${form.brokerZone}`;
}

function folderName(path: string) {
  const parts = path.split(/[\/]/).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 2] : path;
}

// Searchable terminal list, scanned once when the form opens. A pasted path stays available as a fallback.
function TerminalPicker({ path, onPick, invalid, disabled }: {
  path: string; onPick: (path: string) => void; invalid: boolean; disabled: boolean;
}) {
  const [choices, setChoices] = useState<TerminalChoices>();
  const [manual, setManual] = useState(false);
  const [typed, setTyped] = useState(path);

  useEffect(() => {
    let live = true;
    post<TerminalChoices>("/api/terminals", {})
      .then((found) => { if (live) setChoices(found); })
      .catch(() => { if (live) setChoices({ terminals: [], incomplete: true }); });
    return () => { live = false; };
  }, []);

  const options: ComboboxOption[] = (choices?.terminals ?? []).map((terminal) => ({ value: terminal.path, label: terminal.label, description: terminal.path }));
  if (path && !options.some((option) => option.value === path)) options.unshift({ value: path, label: folderName(path), description: path });
  const emptyText = choices?.incomplete ? "No MT5 terminals found. Enter a path manually." : "No matching terminal.";
  return (
    <div className="grid min-w-0 gap-(--space-sub-heading)">
      <FieldGroup label="Terminal" info="Choose the MT5 installation to read from (terminal64.exe), usually in Program Files.">
        <Combobox label="Terminal" options={options} value={path} onValueChange={onPick} disabled={disabled} loading={!choices}
          placeholder={choices ? `Search ${options.length} ${options.length === 1 ? "terminal" : "terminals"}` : "Searching Program Files…"} emptyText={emptyText}
          footer={<Button variant="quiet" onClick={() => setManual(true)}>Enter a path manually</Button>} />
      </FieldGroup>
      {manual && <Field label="Path to terminal64.exe">
        <Input autoComplete="off" spellCheck={false} value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="C:\Program Files\MetaTrader 5\terminal64.exe"
          onBlur={() => typed.trim() && typed.trim() !== path && onPick(typed.trim())}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (typed.trim()) onPick(typed.trim()); } }} />
      </Field>}
      {invalid && <p className="text-xs text-danger">Check the executable path and try again.</p>}
    </div>
  );
}

export function Onboarding({
  initial, alternate, search, onCancel, onReady,
}: {
  initial?: Account;
  alternate?: Account;
  search: URLSearchParams;
  onCancel?: () => void;
  onReady: (account: Account) => void;
}) {
  const [form, setForm] = useState(() => startingForm(initial));
  const [detected, setDetected] = useState<{ name: string; tradeAllowed: boolean; current: boolean } | null>(null);
  const [candidates, setCandidates] = useState<DetectedAccount[]>([]);
  const [focusPassword, setFocusPassword] = useState(0);
  const [nicknameTouched, setNicknameTouched] = useState(!!initial);
  const [passwordOk, setPasswordOk] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [history, setHistory] = useState<SourceState>();
  const [stage, setStage] = useState<Stage>("entry");
  const [verified, setVerified] = useState<VerifiedAccount>();
  const [saved, setSaved] = useState<Account>();
  const [result, setResult] = useState<"empty" | "available" | "partial">("available");
  const [error, setError] = useState<ConnectionError>();
  const change = <K extends keyof Connection>(key: K, value: Connection[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setError((current) => current?.field === key ? undefined : current);
  };

  function editIdentity(key: "login" | "server", value: string) {
    setForm((current) => {
      const next = { ...current, [key]: value };
      return nicknameTouched ? next : { ...next, label: nicknameFor(next.server, next.login) };
    });
  }

  function pick(candidate: DetectedAccount, tradeAllowed = false) {
    setForm((current) => ({ ...current, server: candidate.server, login: candidate.login, label: nicknameTouched ? current.label : nicknameFor(candidate.server, candidate.login) }));
    setDetected({ name: cleanName(candidate.name) || candidate.login, tradeAllowed: candidate.current && tradeAllowed, current: candidate.current });
    setError(undefined);
    if (!candidate.current) setFocusPassword((count) => count + 1);
  }

  const latestDetect = useRef(0);
  async function detect(terminalPath = form.terminalPath) {
    if (!terminalPath.trim()) return;
    const request = ++latestDetect.current; // a slower reply for an earlier terminal must not overwrite this one
    setDetecting(true); setDetected(null); setCandidates([]); setError(undefined);
    try {
      const { account, accounts } = await post<{
        account?: (DetectedAccount & { tradeAllowed?: boolean }) | null; accounts?: DetectedAccount[];
      }>("/api/detect", { terminalPath: terminalPath.trim() });
      if (request !== latestDetect.current) return;
      setForm((current) => ({
        ...current, terminalPath,
      }));
      const list = accounts?.length ? accounts : account ? [{ ...account, current: true }] : [];
      setCandidates(list);
      const first = list.find((entry) => entry.current) ?? list[0];
      if (first) pick(first, account?.tradeAllowed);
    } catch (failure) {
      if (request === latestDetect.current) setError(verificationError(failure));
    } finally { if (request === latestDetect.current) setDetecting(false); }
  }

  const [symbols, setSymbols] = useState<{ name: string; description: string }[] | null>(null);
  const [symbolsLoading, setSymbolsLoading] = useState(false);
  const [symbol, setSymbol] = useState("");
  const [clockStatus, setClockStatus] = useState<{ kind: "reading" | "done" | "error"; text: string } | null>(null);
  const broker = brokerValue(form);
  const [detectedFixed, setDetectedFixed] = useState(false);
  const symbolsRequest = useRef(0);
  const brokerRequest = useRef(0);
  useEffect(() => {
    symbolsRequest.current++; brokerRequest.current++; // replies for the previous terminal are now stale
    setSymbols(null); setSymbol(""); setClockStatus(null); setSymbolsLoading(false);
  }, [form.terminalPath]);

  // Symbols are read lazily, on first open, so merely showing the form never starts a terminal.
  async function loadSymbols() {
    if (symbols || symbolsLoading || !form.terminalPath.trim()) return;
    const request = ++symbolsRequest.current;
    setSymbolsLoading(true);
    try {
      const { symbols: found } = await post<{ symbols: { name: string; description: string }[] }>("/api/symbols", { terminalPath: form.terminalPath.trim() });
      if (request === symbolsRequest.current) setSymbols(found);
    } catch (failure) {
      if (request === symbolsRequest.current) setClockStatus({ kind: "error", text: connectionMessage(failure) });
    } finally { if (request === symbolsRequest.current) setSymbolsLoading(false); }
  }

  function setBrokerChoice(value: string) {
    setDetectedFixed(false);
    if (value.startsWith("z:")) setForm((current) => ({ ...current, basis: "WALL_TIME", brokerZone: value.slice(2), shift: "0" }));
    else setBrokerOffset(Number(value.slice(2)));
  }

  function setBrokerOffset(seconds: number) {
    setForm((current) => ({ ...current, basis: seconds === 0 ? "UTC" : "WALL_TIME", brokerZone: seconds === 0 ? "" : "UTC", shift: String(seconds) }));
  }

  async function readBrokerTime(name: string) {
    const request = ++brokerRequest.current;
    setSymbol(name);
    setClockStatus({ kind: "reading", text: "Reading broker time…" });
    try {
      const { offsetSeconds } = await post<{ offsetSeconds: number }>("/api/broker-time", { terminalPath: form.terminalPath.trim(), symbol: name });
      if (request !== brokerRequest.current) return;
      setBrokerOffset(offsetSeconds);
      setDetectedFixed(offsetSeconds !== 0);
      setClockStatus({ kind: "done", text: `Broker time is ${offsetLabel(offsetSeconds)}` });
    } catch (failure) {
      if (request === brokerRequest.current) setClockStatus({ kind: "error", text: connectionMessage(failure) });
    }
  }

  useEffect(() => { if (focusPassword) document.getElementById("investor-password")?.focus(); }, [focusPassword]);

  function editConnection() {
    setVerified(undefined);
    setSaved(undefined);
    setError(undefined);
    setStage("entry");
  }

  async function checkPassword() {
    setError(undefined);
    setStage("checking");
    setPasswordVisible(false);
    const values = payloadFor(form);
    try {
      validateClock(values);
      const { account } = await post<{ account: VerifiedAccount }>("/api/verify", values);
      setVerified(account);
      setPasswordOk(true);
    } catch (failure) {
      change("password", "");
      setError(verificationError(failure));
    }
    setStage("entry");
  }

  // The time zone step needs a live terminal session, so Connect only appears once the password is confirmed.
  async function verify(event: FormEvent) {
    event.preventDefault();
    if (initial || passwordOk) await confirm();
    else await checkPassword();
  }

  // Changing the terminal or credentials invalidates an earlier confirmation.
  useEffect(() => { setPasswordOk(false); }, [form.terminalPath, form.login, form.server, form.password]);

  async function importHistory(account: Account) {
    setStage("importing");
    try {
      const reportSearch = new URLSearchParams();
      for (const key of ["from", "to"]) {
        const value = search.get(key);
        if (value) reportSearch.set(key, value);
      }
      reportSearch.set("tz", displayZone(account));
      const sync = await post<Record<string, SourceState>>(accountApi(account.accountId, "refresh", reportSearch), {});
      const history = sync.deals;
      if (!history || history.status !== "available" && history.status !== "partial") {
        throw new Error(connectionMessage(history?.reasonCode, "MT5 verified the account, but could not import its history."));
      }
      const partial = history.status === "partial" || Object.values(sync).some((source) => ["partial", "unavailable", "stale"].includes(source.status));
      const summary = await get<{ closedCount: number | null; openCount: number | null; series: unknown[] }>(
        accountApi(account.accountId, "overview", reportSearch),
      );
      setHistory(history);
      setResult(partial ? "partial" : summary.closedCount === 0 && !summary.openCount && !summary.series.length ? "empty" : "available");
      setStage("ready");
    } catch (failure) {
      setError({ title: "History import failed", detail: connectionMessage(failure) });
      setStage("import-error");
    }
  }

  async function confirm() {
    setError(undefined);
    setStage(initial ? "checking" : "importing");
    setPasswordVisible(false);
    try {
      const values = payloadFor(form);
      validateClock(values);
      const { account } = await post<{ account: Account }>("/api/accounts", values);
      setVerified(account);
      setSaved(account);
      change("password", "");
      await importHistory(account);
    } catch (failure) {
      setVerified(undefined);
      setError(verificationError(failure));
      change("password", "");
      setStage("entry");
    }
  }


  const clockInfo = "The time zone your broker stamps its history with. Pick a region if your broker follows daylight saving, so it adjusts automatically; a fixed offset never changes.";
  const showEntry = stage === "entry" || stage === "checking";
  const accountName = saved?.label ?? (form.label.trim() || form.login.trim());
  const connectionAction = initial?.terminalPath ? "Save connection changes" : "Connect terminal";
  const returnLabel = initial ? "Return to workspace" : "Open Account Overview";
  const heading = showEntry ? (initial ? (initial.terminalPath ? "Edit connection" : "Connect terminal") : "Connect account") : headings[stage];
  const accountDetails: Facts = [["Nickname", accountName], ["MT5 login", verified?.login], ["Broker server", verified?.server]];
  const middleStage = stage === "confirmed" || stage === "importing" || stage === "import-error";
  const isChecking = stage === "checking";
  const passwordError = error?.field === "password";
  const terminalError = error?.field === "terminalPath";

  const Body = onCancel ? "div" : "main";
  return (
    <>
      {!onCancel && <header className="scope-bar min-h-[70px] py-3!">
        <span className="min-w-0 truncate text-base font-semibold">
          {middleStage || error ? "MetaTrader 5" : saved?.label ?? initial?.label ?? "No account connected"}
        </span>
        <div className="scope-actions">
          <span className={`status-chip ${verified ? "status-good" : ""}`}>
            <span className={`status-dot${error && !verified ? " bg-danger!" : ""}`} aria-hidden="true" />
            {!verified ? (isChecking ? "Checking connection…" : error ? "Connection failed" : initial ? "Saved account" : "Disconnected") : stage === "ready" ? result === "partial" ? "Partial history" : "History imported" : "MT5 account verified"}
          </span>
        </div>
      </header>}

      <Body id={onCancel ? undefined : "main-content"} className={(onCancel ? "p-8 " : "workspace-content ") + "grid min-w-0 content-start gap-(--space-section-half)"} tabIndex={-1}>
        <header className="grid justify-items-start gap-2">
          <h1 className="text-[32px] leading-tight font-bold">{heading}</h1>
        </header>
        {error && <div className="grid gap-1 rounded-lg bg-rose-800 px-4 py-4 text-white" role="alert">
          <strong className="text-base">{error.title}</strong>
          <p className="text-xs font-medium">{error.detail}</p>
        </div>}

        {showEntry && (
          <form onSubmit={verify} className={`connection-form mt-0! w-full ${onCancel ? "" : "max-w-[780px]"}`} aria-busy={isChecking}>
            <fieldset disabled={isChecking} className="grid min-w-0 gap-(--space-section-half)">
              <section className="grid gap-(--space-item)" aria-labelledby="mt5-terminal">
                <h2 id="mt5-terminal" className={sectionHeading}>MT5 terminal</h2>
                <TerminalPicker path={form.terminalPath} onPick={(path) => { change("terminalPath", path); setDetected(null); setCandidates([]); void detect(path); }}
                  invalid={terminalError} disabled={isChecking || detecting} />
                {!initial && detecting && <span role="status" className="status-chip w-fit"><span className="status-dot" aria-hidden="true" />Reading accounts from this terminal…</span>}
                {candidates.length > 0 && !initial && <FieldGroup label="Account">
                  <Combobox label="Account in this terminal" value={detected ? `${form.login}@${form.server}` : ""} placeholder={`Search ${candidates.length} ${candidates.length === 1 ? "account" : "accounts"}`}
                    options={candidates.map((entry) => ({ value: `${entry.login}@${entry.server}`, label: entry.login, description: [cleanName(entry.name), entry.server].filter(Boolean).join(" · "), badge: entry.current ? "Signed in" : undefined }))}
                    onValueChange={(value) => { const next = candidates.find((entry) => `${entry.login}@${entry.server}` === value); if (next) pick(next); }} />
                </FieldGroup>}
              </section>
              <section className="grid gap-(--space-item) border-t border-divider pt-(--space-section-half)" aria-labelledby="account-credentials">
                <h2 id="account-credentials" className={sectionHeading}>Account credentials</h2>
                <div className={fields}>
                  <Field label="Account nickname"><Input autoComplete="off" value={form.label} onChange={(event) => { setNicknameTouched(true); change("label", event.target.value); }} placeholder="For example, Demo" maxLength={80} /></Field>
                  <Field label="MT5 login"><Input inputMode="numeric" autoComplete="username" pattern="[1-9][0-9]*" required readOnly={!!initial || !!detected} value={form.login} placeholder="Enter MT5 login number" onChange={(event) => editIdentity("login", event.target.value)} /></Field>
                  <Field label="Broker server"><Input autoComplete="off" required readOnly={!!initial || !!detected} value={form.server} placeholder="Enter broker server name" onChange={(event) => editIdentity("server", event.target.value)} maxLength={128} /></Field>
                  {(<div className="ha-field">
                    <label htmlFor="investor-password">Password</label>
                    <div className="relative">
                      <Input id="investor-password" type={passwordVisible ? "text" : "password"} autoComplete="current-password"
                        aria-describedby={passwordError ? "password-error" : undefined} aria-invalid={passwordError || undefined}
                        className={`w-full pr-11!${passwordError ? " border-danger!" : ""}`} placeholder={passwordError ? "Re-enter password" : "Enter password"}
                        value={form.password} onChange={(event) => change("password", event.target.value)} maxLength={512} />
                      <button type="button" className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-lg text-muted hover:text-foreground" onClick={() => setPasswordVisible(!passwordVisible)} aria-label={passwordVisible ? "Hide password" : "Show password"}>
                        {passwordVisible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                      </button>
                    </div>
                    {detected && !detected.current && <p className="mt-2 flex items-center gap-1.5 text-xs text-muted"><Info size={14} aria-hidden="true" />Signing in switches this terminal to this account.</p>}
                    {passwordError && <p id="password-error" className="mt-(--space-tight) text-xs text-danger">Check your password and try again.</p>}
                  </div>)}
                </div>
                {!initial && <div className="flex flex-wrap items-center gap-3">
                  <Button variant="secondary" type="button" disabled={isChecking || !form.login.trim() || !form.server.trim() || !form.terminalPath.trim()} onClick={() => void checkPassword()}>{isChecking ? "Checking…" : "Check password"}</Button>
                  {passwordOk && <span role="status" className="status-chip status-good"><span className="status-dot" aria-hidden="true" />Password confirmed</span>}
                </div>}
              </section>


              {(initial || passwordOk) && <section className="grid gap-(--space-item) border-t border-divider pt-(--space-section-half)" aria-labelledby="time-zone">
                <h2 id="time-zone" className={sectionHeading}>Time zone</h2>
                <div className={fields}>
                  <FieldGroup label="Symbol" info="Pick a symbol you know is trading right now, so the terminal can tell us the broker's clock.">
                    <Combobox label="Symbol" value={symbol} onValueChange={(name) => void readBrokerTime(name)} onOpen={() => void loadSymbols()}
                      options={(symbols ?? []).map((entry) => ({ value: entry.name, label: entry.name, description: entry.description }))}
                      loading={symbolsLoading} disabled={isChecking || !form.terminalPath.trim()}
                      placeholder={form.terminalPath.trim() ? "Search symbols" : "Choose a terminal first"} emptyText="No matching symbol" />
                  </FieldGroup>
                  <FieldGroup label="Broker time zone" info={clockInfo}>
                    <Combobox label="Broker time zone" options={timeZoneChoices(OFFSETS, broker)} value={broker} onValueChange={setBrokerChoice} placeholder="Search UTC offsets or regions" disabled={isChecking} />
                  </FieldGroup>
                </div>
                {clockStatus && <span role={clockStatus.kind === "error" ? "alert" : "status"} className={`flex items-center gap-2 text-sm ${clockStatus.kind === "error" ? "text-danger" : "text-muted"}`}>
                  {clockStatus.kind !== "error" && <span className="status-dot" aria-hidden="true" />}{clockStatus.text}</span>}
                {detectedFixed && <p className="text-sm text-muted">Does your broker change its clock for daylight saving? Pick its region instead so it adjusts automatically.</p>}
              </section>}

              <div className={actions}>
                {(initial || passwordOk) && <Button variant="primary" type="submit">{isChecking ? "Connecting…" : initial ? connectionAction : "Connect"}</Button>}
                {alternate && !initial && <Button variant="quiet" className="min-h-9" onClick={() => onReady(alternate)}>Open {alternate.label} instead</Button>}
              </div>
            </fieldset>
          </form>
        )}

        {stage === "confirmed" && verified && (
          <section className={detailsColumns}>
            <div className="grid min-w-0 gap-(--space-item)">
              <div className="grid gap-2">
                <h2 className={sectionHeading}>Confirm your account</h2>
                <p>The terminal returned the expected login and broker server.</p>
              </div>
              <FactRows facts={accountDetails} />
              <div className={actions}>
                <Button variant="primary" onClick={confirm}>Import history</Button>
                <Button variant="quiet" className="min-h-9" onClick={editConnection}>{initial ? "Edit connection details" : "Change account"}</Button>
              </div>
            </div>
            <FactSection title="Verification" facts={[["MT5 login", "Match"], ["Broker server", "Match"], ["Terminal", "Running"]]} detail="History imports after you confirm this account." />
          </section>
        )}

        {stage === "importing" && (
          <section className={detailsColumns}>
            <div className="grid min-w-0 gap-2" role="status">
              <h2 className={sectionHeading}>{accountName}</h2>
              <div className="flex flex-wrap justify-between gap-2">
                <p>{saved ? "Reading orders and fills." : "Saving the verified account."}</p>
                <span className="text-sm text-muted">{saved ? "Importing" : "Preparing import"}</span>
              </div>
              <progress className="h-2 w-full overflow-hidden rounded-full accent-accent" aria-label="Importing history" />
            </div>
            <FactSection title="Import status" facts={[["Connection", "Verified"], ["Positions", saved ? "Importing" : "Pending"], ["Orders and deals", saved ? "Importing" : "Pending"], ["Available history", "Pending"]]} />
          </section>
        )}

        {stage === "import-error" && saved && (
          <section className={detailsColumns}>
            <div className="grid min-w-0 gap-(--space-item)">
              <h2 className={sectionHeading}>Retry history import</h2>
              <FactRows facts={[["Account", saved.label], ["Broker server", saved.server], ["Last successful sync", "Not confirmed"]]} />
              <div className={actions}>
                <Button variant="primary" onClick={() => { setError(undefined); void importHistory(saved); }}><RefreshCw size={16} aria-hidden="true" />Retry import</Button>
                <Button variant="quiet" className="min-h-9" onClick={editConnection}>Change account</Button>
              </div>
              <Button variant="quiet" className="w-fit" onClick={() => onReady(saved)}>{returnLabel}</Button>
            </div>
            <FactSection title="Import status" facts={[["Connection", "Verified"], ["History request", "Failed"], ["Available history", "Unknown"]]} />
          </section>
        )}

        {stage === "ready" && saved && (
          <section className={detailsColumns}>
            <div className="grid min-w-0 gap-(--space-item)">
              <div className="grid gap-2" role="status">
                <h2 className={sectionHeading}>{result === "empty" ? "No trades in the selected range" : result === "partial" ? "Your trading history is partially available" : "Your trading history is ready"}</h2>
                <p>{initial ? `The connection details for ${saved.label} are saved.` : `Open Account Overview to review ${saved.label}.`}</p>
              </div>
              <FactRows facts={historyFacts(history, displayZone(saved))} />
              <div className="pt-2">
                <Button variant="primary" onClick={() => onReady(saved)}>{returnLabel}<ArrowRight size={16} aria-hidden="true" /></Button>
              </div>
            </div>
            <FactSection title="Connected account" facts={accountDetails} />
          </section>
        )}
      </Body>
    </>
  );
}
