import { ArrowLeft, ArrowUpRight, Database, Info, Minus, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { accountApi, accountUrl, post, useResource, type SourceState } from "./api";
import type { RouteProps } from "./shell";
import { CollapsibleSection } from "./components/molecules/CollapsibleSection";
import { Button } from "./components/atoms/Button";
import { Tooltip } from "./components/atoms/Tooltip";
import { Dropdown } from "./components/atoms/Dropdown";
import { Input } from "./components/atoms/Input";
import { Field } from "./components/molecules/Field";
import { Metric } from "./components/molecules/Metric";
import { FilterPanel } from "./components/molecules/FilterPanel";
import { SortTh, useTableSort } from "./components/molecules/SortHeader";

type Link = { kind: "order" | "deal" | "position"; ticket: string; available: boolean };
type Event = { at?: string | null; kind: string; symbol?: string | null; status?: string | null; retcode?: string | number | null; timeBasis?: string; brokerLinks?: Link[] };
type Run = {
  runId: string;
  sourceId: string;
  recordedAt?: string | null;
  status: string;
  symbols?: string[];
  counts?: { orders?: number | null; rejected?: number | null; errors?: number | null; skipped?: number | null; proposals?: number | null; responses?: number | null };
  errorTypes?: string[];
  timeline?: Event[];
  brokerLinks?: Link[];
  configVersion?: string | null;
  configSnapshot?: Record<string, unknown> | null;
};
type RunList = { rows: Run[]; state: SourceState; nextBefore?: string | null; connected: boolean };
type Mutation = { state?: SourceState; status?: SourceState["status"]; reasonCode?: string | null };

const panel = "rounded-xl border border-divider bg-panel";
const section = "min-w-0 space-y-4 border-t border-divider pt-7";
const cell = "h-[46px] border-b border-divider px-2.5 py-2 text-left text-xs align-middle";
const statuses = [
  { value: "", label: "All statuses" }, { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" }, { value: "partial", label: "Incomplete" }, { value: "running", label: "Running" },
];
const outcomes = [
  { value: "", label: "All outcomes" }, { value: "orderSent", label: "Order sent" },
  { value: "skipped", label: "Skipped" }, { value: "policyRejected", label: "Policy rejected" }, { value: "error", label: "Error" },
];
const errorLabels = {
  policyRejection: "Policy rejection",
  brokerRejection: "Broker rejection",
  connectionError: "Connection error",
  dataUnavailable: "Data unavailable",
} as const;
const errorTypes = [{ value: "", label: "All error types" },
  ...Object.entries(errorLabels).map(([value, label]) => ({ value, label })),
];
const tableViews = ["Run history", "Execution outcomes"] as const;
type TableView = typeof tableViews[number];
const filterKeys = ["status", "outcome", "errorType"] as const;
type FilterKey = typeof filterKeys[number];
type Filters = Partial<Record<"q" | FilterKey | "before", string>>;
const runFilterKeys = ["q", ...filterKeys] as const;
const filterOptions = [
  { name: "status", label: "Status", options: statuses },
  { name: "outcome", label: "Outcome", options: outcomes },
  { name: "errorType", label: "Error type", options: errorTypes },
] as const;
const viewOptions = tableViews.map(view => ({ value: view, label: view }));
const statusText: Record<string, string> = {
  completed: "Completed", failed: "Failed", partial: "Incomplete", running: "Running",
};
const eventText: Record<string, string> = {
  cycle_completed: "Cycle completed", broker_response: "Broker response",
  decision_validated: "Decision validated", policy_rejection: "Policy rejection",
};

function dateLabel(value: string | null | undefined, zone: string) {
  if (!value || Number.isNaN(Date.parse(value))) return "Unavailable";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: zone }).format(new Date(value));
}

function textLabel(value: string) {
  return value.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());
}

function ledgerMessage(code: string | null | undefined, fallback: string) {
  return ({
    invalidLedgerPath: "Enter the full path to the Hercules folder.",
    ledgerNotFound: "No ledger for this broker account was found. Check this is the Hercules folder and the tool has run on this account.",
    ledgerAccountMismatch: "This ledger belongs to a different broker account.",
    ledgerUnavailable: "Could not open the selected ledger.",
    ledgerSchemaUnsupported: "This ledger format is unsupported.",
    ledgerBusy: "The ledger is busy. Try again.",
    ledgerReplaced: "The ledger was replaced. Select its source again.",
    sourceNotConfigured: "Connect a Hercules source first.",
    runUnavailable: "This run is unavailable for the selected account and source.",
    invalidRunCursor: "This page is no longer available. Open the first page.",
    invalidRunFilter: "The selected run filter is unavailable.",
  } as Record<string, string>)[code ?? ""] ?? fallback;
}

function accountScope(search: URLSearchParams) {
  const scope = new URLSearchParams();
  for (const key of ["from", "to", "tz"]) {
    const value = search.get(key);
    if (value) scope.set(key, value);
  }
  return scope;
}

function readFilters(search: URLSearchParams): Filters {
  return Object.fromEntries(runFilterKeys.flatMap(key => {
    const value = search.get(key);
    return value ? [[key, value]] : [];
  }));
}

function recordedErrors(run: Run) {
  return run.errorTypes?.flatMap(code => Object.hasOwn(errorLabels, code) ? [errorLabels[code as keyof typeof errorLabels]] : []).join(", ") || "—";
}

function Metrics({ values, plain = false }: { values: [string, number | null, string?][]; plain?: boolean }) {
  return (
    <dl className={`grid gap-(--space-item) sm:grid-cols-2 ${plain ? "lg:grid-cols-3" : "xl:grid-cols-4"}`}>
      {values.map(([label, value, note]) => <Metric key={label} label={label}
        className={plain ? "bg-transparent! p-0!" : undefined}
        value={value ?? <><span aria-hidden="true">—</span><span className="sr-only">Unavailable</span></>} caption={note} />)}
    </dl>
  );
}

function RunStatus({ value, spacious = false }: { value: string; spacious?: boolean }) {
  const tone = value === "failed" ? "text-danger" : value === "completed" ? "text-[var(--analytics-success)]" : "text-muted";
  return (
    <span className={`font-semibold ${spacious ? "text-base" : "text-xs"} ${tone}`}>
      {statusText[value] ?? textLabel(value)}
    </span>
  );
}

function BrokerLinks({ links, account, search }: { links?: Link[]; account: RouteProps["account"]; search: URLSearchParams }) {
  if (!links?.length) return <p className="text-sm text-muted">No account-bound broker links are recorded.</p>;
  const page = { order: "orders", position: "positions", deal: "deals" } as const;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
      {links.map((link) => (
        <li key={link.kind + link.ticket}>
          {link.available ? (
            <a className="ha-link" href={accountUrl(account.accountId, page[link.kind], accountScope(search), link.ticket)}>
              {textLabel(link.kind)} #{link.ticket}<ArrowUpRight size={13} aria-hidden="true" />
            </a>
          ) : <span>{textLabel(link.kind)} #{link.ticket} <span className="text-muted">· Not in imported broker history</span></span>}
        </li>
      ))}
    </ul>
  );
}

function SymbolOutcomes({ run }: { run: Run }) {
  if (!run.symbols?.length) return null;
  return <CollapsibleSection scope="run" id="symbol-outcomes" title="Symbol outcomes">
    <div className="max-w-full overflow-x-auto">
      <table className="w-full">
        <caption className="sr-only">Recorded outcomes by symbol</caption>
        <thead className="bg-inset text-muted"><tr>{["Symbol", "Outcome", "Proposals", "Sent", "Responses", "Filled volume (lots)", "Evidence"].map(label =>
          <th key={label} className={cell} scope="col">{label}</th>
        )}</tr></thead>
        <tbody>{run.symbols.map(symbol => {
          const events = run.timeline?.filter(event => event.symbol === symbol) ?? [];
          const outcomes = [...new Set(events.flatMap(event => event.status ? [textLabel(event.status)] : []))];
          const responses = events.filter(event => event.retcode != null).map(event => String(event.retcode));
          return <tr key={symbol}>
            <th scope="row" className={cell}>{symbol}</th>
            <td className={cell}>{outcomes.length ? outcomes.join(", ") : "—"}</td>
            <td className={cell}>—</td><td className={cell}>—</td>
            <td className={cell} title="Recorded broker response codes">{responses.length || "—"}</td>
            <td className={cell}>—</td>
            <td className={cell}>{responses.length ? `Broker code ${responses.join(", ")}` : "—"}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </CollapsibleSection>;
}

function RunTimeline({ events, account, search }: {
  events: Event[]; account: RouteProps["account"]; search: URLSearchParams;
}) {
  const [symbol, setSymbol] = useState("");
  const [kind, setKind] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const symbols = [...new Set(events.flatMap(event => event.symbol ? [event.symbol] : []))].sort();
  const kinds = [...new Set(events.map(event => event.kind))].sort();
  const shown = events.map((event, index) => ({ event, index })).filter(({ event }) => (
    (!symbol || event.symbol === symbol) && (!kind || event.kind === kind)
  ));
  const active = shown.find(({ index }) => index === selected)?.event;
  const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: "medium", timeZone: account.reportingZone });

  return <CollapsibleSection scope="run" id="timeline" title="Execution timeline"
    description={<>{shown.length} {shown.length === 1 ? "event" : "events"} · {account.reportingZone}</>}>
    <div className="grid gap-6">
    <header className="flex flex-wrap items-center justify-end gap-4">
      {!!events.length && <FilterPanel label={symbol || kind ? "Filters applied" : "Filters"} title="Timeline filters">{(close) => <>
        <Field label="Symbol"><Dropdown label="Symbol" className="w-full" value={symbol}
          options={[{ value: "", label: "All symbols" }, ...symbols.map(value => ({ value, label: value }))]} onValueChange={setSymbol} /></Field>
        <Field label="Event"><Dropdown label="Event" className="w-full" value={kind}
          options={[{ value: "", label: "All types" }, ...kinds.map(value => ({ value, label: eventText[value] ?? textLabel(value) }))]} onValueChange={setKind} /></Field>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-4">
          <Button variant="quiet" disabled={!symbol && !kind} onClick={() => { setSymbol(""); setKind(""); }}>Clear filters</Button>
          <Button onClick={close}>Done</Button>
        </div>
      </>}</FilterPanel>}
    </header>
    {shown.length ? <div className={`grid min-w-0 items-start gap-6 ${active ? "lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]" : ""}`}>
      <ol aria-label="Run events">
        {shown.map(({ event, index }, row) => {
          const title = eventText[event.kind] ?? textLabel(event.kind);
          const timestamp = event.at ? new Date(event.at) : undefined;
          return <li key={index} className={`grid min-h-20 grid-cols-[66px_16px_minmax(0,1fr)] gap-3 border-t border-divider py-4 pr-2 first:border-t-0 ${index === selected ? "rounded-lg outline outline-accent -outline-offset-1" : ""}`}>
            <span className="pl-1.5 pt-1 text-xs tabular-nums text-muted">{timestamp && Number.isFinite(timestamp.valueOf()) ? timeFormat.format(timestamp) : "—"}</span>
            <span aria-hidden="true" className="flex flex-col items-center gap-1 pt-1.5">
              <span className={`h-[7px] w-[7px] rounded-full ${index === selected ? "bg-accent" : "bg-divider"}`} />
              {row < shown.length - 1 && <span className="w-px flex-1 bg-divider" />}
            </span>
            <div className="grid min-w-0 gap-1">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <button type="button" className="text-left font-semibold" aria-pressed={index === selected}
                  onClick={() => setSelected(index === selected ? null : index)}>{title}</button>
                <span className="text-xs text-muted">{[event.symbol, event.status && textLabel(event.status)].filter(Boolean).join(" · ")}</span>
              </div>
              {event.timeBasis === "cycleRecordedAt" && <span className="text-xs text-muted">Time recorded for the cycle</span>}
            </div>
          </li>;
        })}
      </ol>
      {active && <aside className="grid gap-4 border-t border-divider pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6" aria-label="Selected event evidence">
        <h3 className="font-bold">Event evidence</h3>
        <p className="text-xs text-muted">{[active.symbol, active.retcode != null && `Broker code ${active.retcode}`].filter(Boolean).join(" · ") || "No additional metadata recorded."}</p>
        <BrokerLinks links={active.brokerLinks} account={account} search={search} />
      </aside>}
    </div> : <p className="text-sm text-muted">{events.length ? "No events match the selected filters." : "This record does not include an execution timeline."}</p>}
    </div>
  </CollapsibleSection>;
}

function RunDetail({ account, recordId, revision, search }: RouteProps) {
  const path = recordId ? accountApi(account.accountId, `runs/${encodeURIComponent(recordId)}`) : null;
  const response = useResource<Run>(path, revision);
  const run = response.data;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-(--space-section)">
      {!run && <a className="ha-link" href={accountUrl(account.accountId, "runs", search)}><ArrowLeft size={14} aria-hidden="true" />Hercules Runs</a>}
      {response.loading && !run && <p role="status" className="text-muted">Loading run…</p>}
      {response.error && <p role="alert" className="ha-notice ha-error">{ledgerMessage(response.error, response.error)}</p>}
      {run && (
        <>
          <header className="mb-[calc(var(--space-page)-var(--space-section))] flex flex-wrap items-end justify-between gap-5">
            <div className="min-w-0">
              <a className="ha-link mb-(--space-title-caption)" href={accountUrl(account.accountId, "runs", search)}><ArrowLeft size={14} aria-hidden="true" />Hercules Runs</a>
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="wrap-anywhere text-[32px] font-bold leading-tight">{run.runId}</h1>
                <RunStatus value={run.status} spacious />
              </div>
              <p className="mt-(--space-title-caption) text-sm text-muted">{account.label}</p>
            </div>
            <div className="grid gap-1.5 sm:text-right">
              <p className="text-xs text-muted">{dateLabel(run.recordedAt, account.reportingZone)} · {account.reportingZone}</p>
            </div>
          </header>
          <Metrics plain values={[
            ["Proposals", run.counts?.proposals ?? null], ["Orders sent", run.counts?.orders ?? null], ["Broker responses", run.counts?.responses ?? null],
            ["Policy rejections", run.counts?.rejected ?? null], ["Skipped", run.counts?.skipped ?? null], ["Errors", run.counts?.errors ?? null],
          ]} />
          <div className="ha-section-stack">
          <SymbolOutcomes run={run} />
          <RunTimeline key={run.runId} events={run.timeline ?? []} account={account} search={search} />
          <CollapsibleSection scope="run" id="related" title="Related MT5 records">
            <BrokerLinks links={run.brokerLinks} account={account} search={search} />
          </CollapsibleSection>
          <CollapsibleSection scope="run" id="config" title="Config used">
            {run.configVersion && run.configSnapshot ? (
              <div className="grid gap-3">
                <p className="text-sm text-muted">Recorded revision {run.configVersion}</p>
                <pre className="overflow-auto rounded-lg border border-divider bg-workspace p-3 text-sm">{JSON.stringify(run.configSnapshot, null, 2)}</pre>
              </div>
            ) : <p className="text-sm text-muted">No immutable configuration was recorded for this run.</p>}
          </CollapsibleSection>
          </div>
        </>
      )}
    </div>
  );
}

function RunFilters({ search, update }: { search: URLSearchParams; update: (filters: Filters) => void }) {
  const [filters, setFilters] = useState(() => readFilters(search));
  return <form className="flex flex-wrap items-end gap-4" onSubmit={event => {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("q") ?? "").trim();
    update({ ...filters, q: query });
  }}>
    <Field label="Search runs" className="w-full sm:w-60">
      <Input type="search" className="w-full" name="q" defaultValue={search.get("q") ?? ""} placeholder="Run ID or symbol" maxLength={128} />
    </Field>
    <FilterPanel label={filterKeys.some(key => search.has(key)) ? "Filters applied" : "Filters"} title="Run filters">{(close) => <>
      {filterOptions.map(({ name, label, options }) => <Field key={name} label={label}>
        <Dropdown label={label} className="w-full" value={filters[name] ?? ""} options={options}
          onValueChange={value => setFilters(current => ({ ...current, [name]: value }))} />
      </Field>)}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-4">
        <Button type="button" variant="quiet" disabled={!runFilterKeys.some(key => search.has(key))} onClick={() => { update({}); close(); }}>Clear filters</Button>
        <Button type="submit" onClick={() => setTimeout(close)}>Apply filters</Button>
      </div>
    </>}</FilterPanel>
  </form>;
}

function RunHistory({ account, search, revision, fixture, navigate }: RouteProps) {
  const [tableView, setTableView] = useState<TableView>("Run history");
  const [action, setAction] = useState<"attach" | "refresh" | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [choosing, setChoosing] = useState(false);
  const [sourceRevision, setSourceRevision] = useState(0);
  const activeFilters = readFilters(search);
  const query = accountScope(search);
  for (const key of [...runFilterKeys, "before"]) {
    const value = search.get(key);
    if (value) query.set(key, value);
  }
  const response = useResource<RunList>(accountApi(account.accountId, "runs", query), revision + sourceRevision);
  const data = response.data;
  const rows = data?.rows ?? [];
  // Sorting reorders the runs already loaded on this page.
  const sortedRuns = useTableSort(rows, {
    run: (row) => row.runId, status: (row) => row.status, recorded: (row) => row.recordedAt ? Date.parse(row.recordedAt) : null, symbols: (row) => row.symbols?.length ?? null,
    events: (row) => row.timeline?.length ?? null, orders: (row) => row.counts?.orders ?? null, skipped: (row) => row.counts?.skipped ?? null,
    rejected: (row) => row.counts?.rejected ?? null, errors: (row) => row.counts?.errors ?? null, errorType: (row) => recordedErrors(row) === "—" ? null : recordedErrors(row),
  }, null, ["run", "status", "errorType"]);
  const hasFilters = Object.keys(activeFilters).length > 0;
  const canManage = !fixture;
  const connected = data?.connected ?? false;
  const active = rows.filter((row) => row.status === "running").length;
  const incomplete = rows.filter((row) => row.status === "partial").length;
  const runNote = [active && `${active} active`, incomplete && `${incomplete} incomplete`].filter(Boolean).join(" · ");

  function update(filters: Filters) {
    const next = accountScope(search);
    for (const key of [...runFilterKeys, "before"] as const) {
      if (filters[key]) next.set(key, filters[key]);
    }
    navigate(accountUrl(account.accountId, "runs", next));
  }

  async function submit(kind: "attach" | "refresh", path?: string) {
    if (!canManage || action) return;
    setAction(kind);
    setFeedback(undefined);
    try {
      const result = await post<Mutation>(accountApi(account.accountId, kind === "attach" ? "runs/source" : "runs/refresh"), path ? { path } : {});
      const state = result?.state?.status ?? result?.status;
      if (state === "unavailable" || state === "stale") {
        setFeedback({ text: ledgerMessage(result?.state?.reasonCode ?? result?.reasonCode, "The selected ledger could not be read."), error: true });
      } else {
        if (kind === "attach") setChoosing(false);
        setFeedback({ text: kind === "attach" ? "Ledger source connected." : "Ledger source checked." });
      }
      setSourceRevision((value) => value + 1);
    } catch (err) {
      setFeedback({ text: ledgerMessage(err instanceof Error ? err.message : undefined, err instanceof Error ? err.message : "Could not read the local ledger source."), error: true });
      setSourceRevision((value) => value + 1);
    } finally {
      setAction(null);
    }
  }

  const total = (name: "orders" | "rejected" | "errors") => {
    const values = rows.map((row) => row.counts?.[name]);
    return values.length && values.every((value) => typeof value === "number")
      ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null;
  };

  return (
    <div className="grid min-w-0 gap-(--space-item)">
      <header className="mb-[calc(var(--space-page)-var(--space-item))] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[32px] font-bold leading-tight">Hercules Runs</h1>
        </div>
        {connected && canManage && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={() => setChoosing(!choosing)} aria-expanded={choosing}><Database size={16} aria-hidden="true" />Change source</Button>
            <Button type="button" disabled={action !== null} onClick={() => void submit("refresh")}><RefreshCw size={16} aria-hidden="true" />Refresh logs</Button>
          </div>
        )}
      </header>
      {response.error && <p role="alert" className="ha-notice ha-error">{ledgerMessage(response.error, response.error)}</p>}
      {action && <p role="status" className="text-sm text-muted">Checking ledger source…</p>}
      {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "ha-notice ha-error" : "ha-notice"}>{feedback.text}</p>}
      {!data && response.loading && <p role="status" className="border-t border-divider pt-5 text-muted">Loading run history…</p>}
      {data && !connected && (
        <section className="flex min-h-95 flex-col items-center justify-center gap-3 border-t border-divider p-6 text-center">
          <h2 className="text-xl font-bold">Hercules logs unavailable</h2>
          <p className="max-w-lg text-sm text-muted">Connect a Hercules ledger to review recorded runs. Your MT5 account history, reports and journal are available independently.</p>
          {canManage && !choosing && <Button variant="primary" type="button" onClick={() => setChoosing(true)}><Database size={16} aria-hidden="true" />Choose a source</Button>}
        </section>
      )}
      {choosing && canManage && (
        <form className={panel + " space-y-4 p-5"} onSubmit={(event) => {
          event.preventDefault();
          const path = String(new FormData(event.currentTarget).get("path") ?? "").trim();
          if (!/^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(path)) {
            setFeedback({ text: "Enter the full path to the Hercules folder.", error: true });
            return;
          }
          void submit("attach", path);
        }}>
          <h2 className="text-xl font-semibold">Choose the Hercules folder</h2>
          <label className="block max-w-2xl text-sm font-medium" htmlFor="hercules-ledger-path">Hercules folder</label>
          <Input id="hercules-ledger-path" name="path" autoComplete="off" required className="block w-full max-w-2xl" placeholder="C:\Users\you\Documents\GitHub\Hercules" />
          <p className="text-sm text-muted">Analytics finds this account’s ledger from the folder and opens it read-only.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={action !== null} type="submit" variant="primary">Connect source</Button>
            <Button type="button" onClick={() => setChoosing(false)}>Cancel</Button>
          </div>
        </form>
      )}
      {connected && data && (
        <>
          {data.state.status !== "available" && (
            <div role="status" className="ha-notice text-muted">
              {data.state.status === "stale" ? "Ledger unavailable. Showing the last imported evidence." :
                data.state.status === "partial" ? "Only part of the ledger history was available." :
                data.state.status === "pending" ? "Waiting for the first source read." : "Hercules logs are unavailable."}
            </div>
          )}
          <RunFilters key={JSON.stringify(activeFilters)} search={search} update={update} />
          <Metrics values={[
            ["Runs", data.state.status === "unavailable" && !rows.length ? null : rows.length, runNote || "On this page"],
            ["Orders sent", total("orders")], ["Rejected decisions", total("rejected")], ["Errors", total("errors")],
          ]} />
          {active > 0 && <div role="status" className="flex flex-wrap items-center gap-2 rounded-[10px] bg-inset p-4 text-xs"><strong>{active === 1 ? "A run is in progress" : `${active} runs are in progress`}</strong><span className="text-muted">Results are partial.</span></div>}
          <section className="grid gap-(--space-heading-content) border-t border-divider pt-(--space-section-half)">
            <header className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <h2 className="sr-only">{tableView}</h2>
                <Dropdown label="Run table view" variant="heading" value={tableView} options={viewOptions} onValueChange={view => setTableView(view as TableView)} />
                <span className="text-xs text-muted" aria-live="polite">{rows.length} {rows.length === 1 ? "run" : "runs"}</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted"><span>Times in {account.reportingZone}</span><Tooltip text="A dash means the ledger did not supply the value."><Info size={15} aria-label="More information" role="img" /></Tooltip></div>
            </header>
            {rows.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">{tableView} for {account.label}</caption>
                  <thead className="bg-inset text-muted"><tr>{(tableView === "Run history"
                    ? [["run", "Run"], ["status", "Status"], [null, "Source"], [null, "Account"], ["recorded", "Recorded"], ["symbols", "Symbols"]]
                    : [["run", "Run"], ["events", "Events"], ["orders", "Orders sent"], ["skipped", "Skipped"], ["rejected", "Rejected"], ["errors", "Errors"], ["errorType", "Error type"]]
                  ).map(([key, label]) => key ? <SortTh key={key} id={key} label={label} className={cell + " h-10!"} sort={sortedRuns.sort} onSort={sortedRuns.onSort} /> : <th className={cell + " h-10!"} scope="col" key={label}>{label}</th>)}</tr></thead>
                  <tbody>{sortedRuns.rows.map((row) => (
                    <tr key={row.sourceId + row.runId}>
                      <td className={cell}><a href={accountUrl(account.accountId, "runs", search, row.runId)} className="ha-link">{row.runId}<ArrowUpRight size={13} aria-hidden="true" /></a></td>
                      {tableView === "Run history" ? <><td className={cell}><RunStatus value={row.status} /></td>
                      <td className={cell}>Recorded</td>
                      <td className={cell}>{account.label}</td>
                      <td className={cell}>{dateLabel(row.recordedAt, account.reportingZone)}</td>
                      <td className={cell}>{row.symbols?.length ? row.symbols.join(", ") : "Unavailable"}</td>
                      </> : <><td className={cell}>{row.timeline?.length ?? "—"}</td><td className={cell}>{row.counts?.orders ?? "—"}</td><td className={cell}>{row.counts?.skipped ?? "—"}</td><td className={cell}>{row.counts?.rejected ?? "—"}</td><td className={cell}>{row.counts?.errors ?? "—"}</td><td className={cell}>{recordedErrors(row)}</td></>}
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <div className="grid min-h-56 content-center justify-items-center gap-2 border-t border-divider p-6 text-center"><h3 className="text-lg font-bold">{data.state.status === "available" ? "No matching runs" : "Hercules logs unavailable"}</h3><p className="text-sm text-muted">{data.state.status === "available" ? hasFilters ? "No runs match these filters." : "No runs were recorded in this range." : "Run history is unavailable for this view."}</p></div>}
            {(search.has("before") || data.nextBefore) && (
              <div className="flex flex-wrap items-center gap-2 p-4">
                {search.has("before") && <Button type="button" onClick={() => update(activeFilters)}>First page</Button>}
                {data.nextBefore && <Button type="button" onClick={() => update({ ...activeFilters, before: data.nextBefore ?? undefined })}>Older runs</Button>}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export function Runs(props: RouteProps) {
  return props.recordId ? <RunDetail {...props} /> : <RunHistory key={props.account.accountId} {...props} />;
}
