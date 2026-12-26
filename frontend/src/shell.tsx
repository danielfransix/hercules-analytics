import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BarChart3, BookOpen, Grid, HelpCircle, Layers, LineChart, RefreshCw, Settings } from "lucide-react";
import { embedded, embeddedFirst } from "./sideBySide";
import { accountApi, accountUrl, post, useEscape, useResource, type Account, type AccountList, type Page, type SourceState } from "./api";
import { connectionMessage, Onboarding } from "./onboarding";
import { openSection } from "./components/molecules/CollapsibleSection";
import { Modal } from "./components/molecules/Modal";
import { Toast } from "./components/molecules/Toast";
import { Button } from "./components/atoms/Button";
import { HerculesMark } from "./components/atoms/HerculesMark";
import { Dropdown } from "./components/atoms/Dropdown";
import { displayZone, useDisplayZone } from "./displayZone";
import { DateRangeCalendar } from "./components/organisms/DateRangeCalendar";
import { WorkspaceLayout } from "./components/templates/WorkspaceLayout";
import { WorkspaceTabs, useWorkspaceTabs } from "./workspace-tabs";
import { OpenWorkspaceTabContext } from "./workspace-tab-context";

export type RouteProps = {
  account: Account;
  accounts: Account[];
  page: Page;
  recordId: string | null;
  subpage?: string | null;
  search: URLSearchParams;
  fixture: boolean;
  revision: number;
  dealSource?: SourceState;
  navigate: (href: string, replace?: boolean) => void;
  openOnboarding: (initial?: Account) => void;
  reloadAccounts: () => void;
};

const links = [
  { page: "overview", title: "Overview", icon: Grid },
  { page: "activity", title: "Trading Activity", icon: LineChart },
  { page: "performance", title: "Performance", icon: BarChart3 },
  { page: "runs", title: "Hercules Runs", icon: Layers },
  { page: "journal", title: "Journal", icon: BookOpen },
  { page: "settings", title: "Settings", icon: Settings },
] as const;
const pages = new Set<Page>([...links.map(({ page }) => page), "positions", "orders", "deals", "compare", "view"]);
type Route = { accountId: string | null; page: Page; recordId: string | null; subpage: string | null; search: URLSearchParams };

function browserRoute(): Route {
  try {
    const parts = window.location.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const account = parts[0] === "accounts" ? parts[1] : null;
    const page = (account ? parts[2] : parts[0]) as Page;
    return {
      accountId: account ?? null,
      page: pages.has(page) ? page : "overview",
      recordId: account ? parts[3] ?? null : null,
      subpage: account ? parts[4] ?? null : null,
      search: new URLSearchParams(window.location.search),
    };
  } catch {
    return { accountId: null, page: "overview", recordId: null, subpage: null, search: new URLSearchParams() };
  }
}

function scopeOnly(search: URLSearchParams) {
  const scope = new URLSearchParams();
  for (const key of ["from", "to", "tz"]) {
    const value = search.get(key);
    if (value) scope.set(key, value);
  }
  return scope;
}

function shiftDate(value: string, days: number) {
  const date = new Date(value.slice(0, 10) + "T00:00:00Z");
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateAt(value: string | number, zone: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return date.toISOString().startsWith(value + "T") ? value : "";
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  return ["year", "month", "day"].map((key) => parts.find((part) => part.type === key)?.value).join("-");
}

function knownZone(value: string, fallback: string) {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: value });
    return value;
  } catch {
    return fallback;
  }
}

function scopeDates(account: Account, route: Route, source?: SourceState) {
  const fallback = knownZone(displayZone(account), account.reportingZone);
  const zone = knownZone(route.search.get("tz") || fallback, fallback);
  const from = route.search.get("from") || source?.coveredRanges?.[0]?.from || "";
  const to = route.search.get("to") || source?.coveredRanges?.at(-1)?.to || "";
  // An exclusive end timestamp after local midnight still includes part of that day.
  const end = /^\d{4}-\d{2}-\d{2}$/.test(to)
    ? shiftDate(dateAt(to, zone), -1)
    : dateAt(new Date(to).getTime() - 1, zone);
  return { zone, first: dateAt(from, zone), last: end };
}

const datePresets = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "ytd", label: "Year to date" },
] as const;

function RangeControl({ account, route, source, navigate }: {
  account: Account; route: Route; source?: SourceState; navigate: RouteProps["navigate"];
}) {
  const [open, setOpen] = useState(false);
  useEscape(open, () => setOpen(false));
  const { zone, first, last } = scopeDates(account, route, source);

  function apply(start?: string, end?: string) {
    setOpen(false);
    const next = new URLSearchParams(route.search);
    if (start && end) {
      next.set("from", start);
      next.set("to", shiftDate(end, 1));
    } else {
      next.delete("from");
      next.delete("to");
    }
    next.set("tz", zone);
    navigate(accountUrl(account.accountId, route.page, next, route.recordId ?? undefined));
  }

  function pickRange(value: string) {
    if (value === "custom") {
      setOpen(true);
      return;
    }
    if (value === "all") {
      apply();
      return;
    }
    const today = dateAt(new Date().toISOString(), zone);
    const start = {
      today,
      week: shiftDate(today, -((new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7)),
      month: today.slice(0, 7) + "-01",
      "30": shiftDate(today, -29),
      "90": shiftDate(today, -89),
      ytd: today.slice(0, 4) + "-01-01",
    }[value as (typeof datePresets)[number]["value"]];
    if (start) apply(start, today);
  }

  const summary = formatScopeRange(first, last);
  return (
    <div className="scope-date">
      <Dropdown id="scope-date-range" label="Date range" value="current" className="w-full" options={[
        { value: "current", label: summary ?? "Select date range" },
        ...datePresets,
        ...(source?.coveredRanges?.length ? [{ value: "all", label: "All history" }] : []),
        { value: "custom", label: "Custom…" },
      ]} onValueChange={pickRange} />
      {open && <DateRangeCalendar start={first} end={last} zone={zone} onApply={apply} onCancel={() => {
        setOpen(false);
        requestAnimationFrame(() => document.getElementById("scope-date-range")?.focus());
      }} />}
    </div>
  );
}

const scopeDateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function formatScopeRange(first: string, last: string) {
  return first && last && first <= last
    ? scopeDateFormat.formatRange(new Date(first + "T00:00:00Z"), new Date(last + "T00:00:00Z"))
    : null;
}

export function connectionStatus(account: Account, source?: SourceState, fixture = false) {
  if (fixture) return "Sample data";
  if (!account.terminalPath || source?.status === "notConnected") return "Terminal not connected";
  if (!source) return "Terminal status unknown";
  return {
    pending: "Awaiting first sync",
    available: "Last sync succeeded",
    partial: "Last sync returned partial history",
    stale: "Sync failed · cached history",
    unavailable: "Sync unavailable",
  }[source.status];
}

function Freshness({ source, account }: { source?: SourceState; account: Account }) {
  const good = !!account.terminalPath && source?.status === "available";
  const time = good && source.lastSuccessAt && new Date(source.lastSuccessAt);
  return (
    <span className={`status-chip ${good ? "status-good" : "status-muted"}`}>
      <span className="status-dot" />{connectionStatus(account, source)}
      {time && <span className="scope-sync-time">at <time dateTime={source.lastSuccessAt ?? undefined}>{new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: account.reportingZone, timeZoneName: "short" }).format(time)}</time></span>}
    </span>
  );
}

function selectedDefault(accounts: Account[], fixture: boolean) {
  const remembered = fixture ? null : window.localStorage.getItem("hercules-account");
  return accounts.find((account) => account.accountId === remembered) ?? accounts[0];
}

function Sidebar({ account, currentPage, scope, fixture, onLeave }: {
  account?: Account; currentPage: Page; scope: URLSearchParams; fixture: boolean; onLeave?: () => void;
}) {
  return (
    <aside className="sidebar">
      {account ? (
        <a className="sidebar-brand" href={accountUrl(account.accountId, "overview", scope)} aria-label="Hercules Analytics" onClick={onLeave}>
          <HerculesMark />
        </a>
      ) : (
        <span className="sidebar-brand" aria-label="Hercules Analytics" role="img"><HerculesMark /></span>
      )}
      <nav aria-label="Workspace">
        {links.map(({ page, title, icon: Icon }) => (
          account ? (
            <a key={page} className="rail-item" href={accountUrl(account.accountId, page, scope)} aria-label={title} aria-current={currentPage === page ? "page" : undefined} onClick={onLeave}>
              <Icon size={20} aria-hidden="true" /><span className="rail-tooltip" aria-hidden="true">{title}</span>
            </a>
          ) : (
            <span key={page} className="rail-item" role="link" aria-disabled="true" aria-label={title} aria-current={currentPage === page ? "page" : undefined}>
              <Icon size={20} aria-hidden="true" /><span className="rail-tooltip" aria-hidden="true">{title}</span>
            </span>
          )
        ))}
      </nav>
      <details className="rail-help">
        <summary className="rail-item" aria-label="Help"><HelpCircle size={19} aria-hidden="true" /><span className="rail-tooltip" aria-hidden="true">Help</span></summary>
        <p>{fixture ? "This workspace uses sample MT5 data." : "Hercules Analytics reads account history through your local MT5 terminal."}</p>
      </details>
    </aside>
  );
}

export function Shell({ render }: { render: (props: RouteProps) => ReactNode }) {
  const [route, setRoute] = useState(browserRoute);
  const [revision, setRevision] = useState(0);
  const [rosterRevision, setRosterRevision] = useState(0);
  const [enrolling, setEnrolling] = useState<{ initial?: Account }>();
  useDisplayZone();
  const [recent, setRecent] = useState<Account>();
  const [refreshing, setRefreshing] = useState<string>();
  const [refreshFeedback, setRefreshFeedback] = useState<{ id: string; message: string; failure: boolean }>();
  const list = useResource<AccountList>("/api/accounts", rosterRevision);
  const accounts = list.data?.accounts ?? [];
  const fixture = list.data?.fixture ?? false;
  const fallback = selectedDefault(accounts, fixture);
  const account = route.accountId
    ? accounts.find(({ accountId }) => accountId === route.accountId) ?? (recent?.accountId === route.accountId ? recent : undefined)
    : fallback;
  const reportZone = account ? displayZone(account) : undefined;
  const reportSearch = new URLSearchParams(route.search);
  if (reportZone) reportSearch.set("tz", reportZone);
  const status = useResource<Record<string, SourceState>>(account ? accountApi(account.accountId, "status") : null, revision);

  const preferences = useResource<{ preferences: { refreshSeconds?: number } }>(
    account && !fixture ? accountApi(account.accountId, "settings") : null,
    rosterRevision,
  );

  const navigate = useCallback((href: string, replace = false, workspaceTabId?: number) => {
    const previous = window.history.state;
    const tabId = workspaceTabId ?? previous?.workspaceTabId;
    if (href === window.location.pathname + window.location.search && tabId === previous?.workspaceTabId) return;
    if (replace) {
      window.history.replaceState({ ...previous, workspaceTabId: tabId }, "", href);
    } else {
      window.history.replaceState({ ...previous, scrollY: window.scrollY }, "");
      window.history.pushState({ scrollY: 0, workspaceTabId: tabId }, "", href);
      window.scrollTo(0, 0);
    }
    setRoute(browserRoute());
  }, []);

  const workspaceTabs = useWorkspaceTabs(
    window.location.pathname + window.location.search,
    account ? accountUrl(account.accountId, "overview", scopeOnly(reportSearch)) : undefined,
    navigate,
    !embedded && Boolean(account && route.accountId),
  );

  const openTabRef = useRef(workspaceTabs.open);
  openTabRef.current = workspaceTabs.open;
  useEffect(() => {
    const previousRestoration = history.scrollRestoration;
    history.scrollRestoration = "manual";
    let frame = 0;
    function syncLocation() {
      setEnrolling(undefined);
      setRoute(browserRoute());
      const previousScroll = Number(window.history.state?.scrollY ?? 0);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => window.scrollTo(0, previousScroll));
    }
    const handleLink = (event: MouseEvent) => {
      // Ctrl/Cmd+click opens the page in a new app tab instead of a new browser tab.
      const newAppTab = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
      if (event.button || event.defaultPrevented || event.altKey || event.shiftKey || ((event.metaKey || event.ctrlKey) && !newAppTab)) return;
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!anchor || anchor.target || anchor.download || anchor.origin !== location.origin || anchor.hash || anchor.pathname.startsWith("/api/")) return;
      if (!anchor.pathname.startsWith("/accounts/") && anchor.pathname !== "/settings" && anchor.pathname !== "/") return;
      event.preventDefault();
      if (!(newAppTab && openTabRef.current(anchor.pathname + anchor.search))) navigate(anchor.pathname + anchor.search);
    };
    window.addEventListener("popstate", syncLocation);
    document.addEventListener("click", handleLink);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("popstate", syncLocation);
      document.removeEventListener("click", handleLink);
      history.scrollRestoration = previousRestoration;
    };
  }, [navigate]);

  useEffect(() => {
    if (!route.accountId && account && !enrolling) navigate(accountUrl(account.accountId, route.page, route.search), true);
  }, [account, enrolling, route]);

  useEffect(() => {
    if (account && !fixture) window.localStorage.setItem("hercules-account", account.accountId);
  }, [account, fixture]);

  function finishOnboarding(connected: Account, page?: "settings") {
    if (page === "settings") openSection("settings", "settings-account");
    setRecent(connected);
    setEnrolling(undefined);
    setRosterRevision((value) => value + 1);
    setRevision((value) => value + 1);
    if (page) {
      navigate(accountUrl(connected.accountId, page, scopeOnly(route.search)), true);
    } else if (route.accountId === connected.accountId) {
      navigate(accountUrl(connected.accountId, route.page, route.search, route.recordId ?? undefined), true);
    } else {
      navigate(accountUrl(connected.accountId, "overview", scopeOnly(route.search)), true);
    }
  }

  async function refresh() {
    if (!account?.terminalPath || fixture || refreshing) return;
    const id = account.accountId;
    setRefreshFeedback(undefined);
    setRefreshing(id);
    try {
      const sources = await post<Record<string, SourceState>>(accountApi(id, "refresh", scopeOnly(reportSearch)), {});
      const deals = sources.deals;
      if (deals?.status === "available") {
        setRefreshFeedback({ id, message: "Account data refreshed.", failure: false });
      } else if (deals?.status === "partial") {
        setRefreshFeedback({ id, message: "Some history is unavailable. Showing the data MT5 returned.", failure: false });
      } else {
        setRefreshFeedback({ id, message: connectionMessage(deals?.reasonCode, "The history refresh did not complete."), failure: true });
      }
    } catch (error) {
      setRefreshFeedback({ id, message: connectionMessage(error), failure: true });
    } finally {
      setRefreshing(undefined);
      setRevision((value) => value + 1);
    }
  }

  useEffect(() => {
    const seconds = preferences.data?.preferences.refreshSeconds ?? 0;
    if (embedded || !account?.terminalPath || fixture || enrolling || refreshing || seconds < 15) return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible") void refresh();
      else setRevision((value) => value + 1);
    }, seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [account, enrolling, fixture, preferences.data, refreshing, reportZone, revision, route]);

  if (!list.data && list.loading) return <main className="shell-splash" role="status"><h1>Hercules Analytics</h1><p>Loading accounts…</p></main>;
  if (!list.data && list.error) return (
    <main className="shell-splash"><h1>Hercules Analytics</h1><p role="alert">Could not reach the local analytics server.</p>
      <Button onClick={() => setRosterRevision((value) => value + 1)}>Try again</Button>
    </main>
  );
  if (fixture && !account) return (
    <main className="shell-splash">
      <h1>Account unavailable</h1>
      <p>This account does not exist in the synthetic workspace.</p>
      {fallback && <Button onClick={() => finishOnboarding(fallback)}>Open the synthetic account</Button>}
    </main>
  );
  const scoped = scopeOnly(reportSearch);
  // Nothing saved yet (first launch, or the app data was cleared): the guided setup takes the whole window.
  if (!account && !accounts.length && !enrolling?.initial) return <Onboarding guided search={route.search} onReady={finishOnboarding} />;
  if (!account) return (
    <WorkspaceLayout sidebar={<Sidebar account={fallback} currentPage="settings" scope={scoped} fixture={fixture} onLeave={() => setEnrolling(undefined)} />}>
      <Onboarding initial={enrolling?.initial} alternate={fallback ?? accounts[0]} search={route.search} onReady={finishOnboarding} />
    </WorkspaceLayout>
  );
  const currentPage = ["positions", "orders", "deals", "view"].includes(route.page) ? "activity" : route.page === "compare" ? "overview" : route.page;
  const reportAccount = { ...account, reportingZone: reportZone ?? account.reportingZone };
  const scopeRoute = { ...route, search: reportSearch };
  const { first, last } = scopeDates(reportAccount, scopeRoute, status.data?.deals);
  // Journal notes are keyed by the account's saved zone.
  const shownAccount = route.page === "journal" || route.page === "settings" ? account : reportAccount;
  const dateRange = formatScopeRange(first, last);
  const comparedAccounts = Math.min(4, new Set(route.search.getAll("account").filter((id) => accounts.some((entry) => entry.accountId === id))).size || 1);
  const scopeSummary = (route.page === "compare"
    ? [`${comparedAccounts} ${comparedAccounts === 1 ? "account" : "accounts"}`, dateRange]
    : [account.label, account.currency, dateRange]).filter(Boolean).join(" · ");
  const feedback = refreshFeedback?.id === account.accountId ? refreshFeedback : undefined;
  const availableAccounts = accounts.some((item) => item.accountId === account.accountId) ? accounts : [...accounts, account];
  const routeProps: RouteProps = {
    account: shownAccount, accounts, page: route.page, recordId: route.recordId, subpage: route.subpage, search: reportSearch, fixture,
    revision, dealSource: status.data?.deals, navigate, openOnboarding: (initial) => setEnrolling({ initial }), reloadAccounts: () => setRosterRevision((value) => value + 1),
  };
  // Inside a side-by-side pane only the page itself shows, with no sidebar or scope bar.
  if (embedded) return <main id="main-content" tabIndex={-1} className="workspace-content analytics-embed" data-first={embeddedFirst || undefined}>{render(routeProps)}</main>;
  return (
    <WorkspaceLayout skipToContent topBar={<WorkspaceTabs workspace={workspaceTabs} accounts={availableAccounts} />}
      sidebar={<Sidebar account={account} currentPage={currentPage} scope={scoped} fixture={fixture} />}>
        <header className="scope-bar">
          <div className="scope-context">
            {route.page === "compare"
              ? <span className="scope-summary" title={scopeSummary}>{scopeSummary}</span>
              : <>
                <Dropdown id="active-account" label="Account" className="scope-account-dropdown" value={account.accountId}
                  options={availableAccounts.map(({ accountId, label, login }) => ({ value: accountId, label: `${label} · ${login}` }))}
                  onValueChange={(accountId) => {
                    const page = ["positions", "orders", "deals"].includes(route.page) ? "activity" : route.page;
                    navigate(accountUrl(accountId, page, scoped));
                  }} />
                <RangeControl account={reportAccount} route={scopeRoute} source={status.data?.deals} navigate={navigate} />
              </>}
          </div>
          <div className="scope-actions">
            {fixture ? <span className="status-chip status-muted"><span className="status-dot" />Sample MT5 data</span> : <Freshness source={status.data?.deals} account={reportAccount} />}
            {!fixture && account.terminalPath && (
              <Button onClick={refresh} disabled={Boolean(refreshing)}><RefreshCw size={16} aria-hidden="true" />{refreshing === account.accountId ? "Refreshing…" : "Refresh data"}</Button>
            )}
          </div>
        </header>
        {feedback && <Toast message={feedback.message} failure={feedback.failure} onDismiss={() => setRefreshFeedback(undefined)} />}
        {list.error && <div className="workspace-notice" role="status">Showing the last available account list. {list.error}</div>}
        {status.error && <div className="workspace-notice" role="status">Current connection status is unavailable. Cached records may still be usable.</div>}
        <main id="main-content" tabIndex={-1} className="workspace-content" key={workspaceTabs.activeId}>
          <OpenWorkspaceTabContext.Provider value={workspaceTabs.open}>
            {render(routeProps)}
          </OpenWorkspaceTabContext.Provider>
        </main>
        {enrolling && <Modal side label={enrolling.initial ? "Edit account" : "Add account"} onClose={() => setEnrolling(undefined)}>
          <Onboarding initial={enrolling.initial} search={route.search} onCancel={() => setEnrolling(undefined)} onReady={finishOnboarding} />
        </Modal>}
    </WorkspaceLayout>
  );
}

