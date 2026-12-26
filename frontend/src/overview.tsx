import { ScrollTable } from "./components/molecules/ScrollTable";
import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, ChartNoAxesColumn, Info, Minus, Plus } from "lucide-react";
import { accountApi, accountUrl, get, useResource, type SourceState } from "./api";
import { Button } from "./components/atoms/Button";
import { SortTh, useTableSort } from "./components/molecules/SortHeader";
import { Tooltip } from "./components/atoms/Tooltip";
import { Dropdown } from "./components/atoms/Dropdown";
import { CollapsibleSection, useSectionOpen } from "./components/molecules/CollapsibleSection";
import { Field } from "./components/molecules/Field";
import { Metric } from "./components/molecules/Metric";
import { SegmentedControl } from "./components/molecules/SegmentedControl";
import type { RouteProps } from "./shell";

type Scope = { from: string | null; to: string | null; zone: string };
type Point = { at: string; net: string; cumulativeNet: string };
type Bucket = { key: string; label: string; closedCount: number; knownCount: number; net: string | null; wins: number; losses: number; winRate: string | null };
type PatternBucket = { key: string; label: string; count: number };
type PatternPoint = { positionId: string; symbol: string | null; netRealized: string | null; peakLots: string | null; slPercent?: string | null; tpPercent?: string | null };
type PatternSizeBand = { label: string; count: number; knownCount: number; net: string | null };
type PatternCoverage = "available" | "partial" | "stale" | "unavailable";
type PositionPatterns = {
  holdingTime: PatternBucket[];
  pnl: PatternBucket[];
  sizeVsPnl: PatternSizeBand[];
  best: PatternPoint[];
  worst: PatternPoint[];
  dailyConsistency: { activeDays: number; positiveDays: number; unknownDays: number; positiveDayRate: string | null };
  coverage: Record<"holdingTime" | "pnl" | "sizeVsPnl" | "dailyConsistency", PatternCoverage>;
};
type Breakdown = "symbol" | "session" | "day" | "side" | "hour";
type Frame = "execution" | "day" | "month";
type OverviewReport = {
  currency: string;
  state: SourceState["status"];
  scope: Scope;
  source: SourceState & { completeForScope: boolean };
  liveSource: SourceState;
  equity: string | null;
  realizedNet: string | null;
  maxDrawdown: string | null;
  openExposure: string | null;
  closedCount: number | null;
  closedNet: string | null;
  closedCoverage: "available" | "partial";
  knownCount: number;
  lossCount: number;
  flatCount: number;
  winRate: string | null;
  profitFactor: string | null;
  expectancy?: string | null;
  averageWin?: string | null;
  averageLoss?: string | null;
  series: Point[];
  breakdowns: Record<Breakdown, Bucket[]>;
  positionPatterns?: PositionPatterns;
};
type Comparison = {
  accountId: string;
  currency: string;
  scope: Scope;
  source: SourceState & { completeForScope: boolean };
  realizedNet: string | null;
  normalizedReturn: string | null;
  series?: Point[];
  closedCount?: number | null;
  winRate?: string | null;
  profitFactor?: string | null;
  expectancy?: string | null;
  maxDrawdown?: string | null;
  breakdowns?: Record<Breakdown, Bucket[]>;
};
type Range = { from: string; to: string };
type LossBand = { key: string; label: string; positionIds: string[] };
type LossAnalysis = { cohorts: Record<string, string[]>; giveback: LossBand[]; timeInProfit: LossBand[]; coverage?: { estimated?: number }; lifetime?: { count: number; averageProfitSeconds?: number; averageLossSeconds?: number; averageProfitShare?: number; averageLossShare?: number; averageTakeProfitPercent?: number | null; takeProfitCount?: number; averageStopLossPercent?: number | null; stopLossCount?: number } };

const breakdownTabs: { id: Breakdown; label: string }[] = [
  { id: "symbol", label: "By symbol" },
  { id: "session", label: "By session" },
  { id: "day", label: "By trading day" },
  { id: "side", label: "By side" },
  { id: "hour", label: "By entry hour" },
];
const statusText: Record<SourceState["status"], string> = {
  pending: "History import is pending.",
  available: "History available",
  partial: "Partial history. Figures cover known records.",
  stale: "Showing the last available history.",
  unavailable: "History is unavailable for this range.",
  notConnected: "Connect an account to import history.",
};
const section = "border-t border-divider py-(--space-section-half)";
const sectionTitle = "text-base font-bold";
// Separators sit on top of every row after the first, so no row (even the last visible one in a scroller) carries a bottom line.
const rowDividers = "[&_tbody_tr:not(:first-child)>*]:border-t [&_tr>*]:border-divider";
const table = `w-full border-collapse text-[13px] [&_th]:font-semibold [&_th]:text-muted [&_thead_th]:border-b [&_th]:px-4 [&_td]:px-4 [&_th]:py-2.5 [&_td]:py-3.5 ${rowDividers}`;
const comparisonTable = `w-full border-collapse text-xs [&_th]:h-10 [&_td]:h-10 [&_th]:px-5 [&_td]:px-5 [&_th]:font-semibold [&_thead_th]:text-muted ${rowDividers}`;
const quietLink = "ha-link shrink-0";
const reportButton = "ha-button whitespace-nowrap";
const timeframes = [
  { value: "execution", label: "By execution" },
  { value: "day", label: "D1 · Daily" },
  { value: "month", label: "MN1 · Monthly" },
] as const;
const frameLabels: Record<Frame, string> = { execution: "By execution", day: "D1", month: "MN1" };
const cohortLabels = [
  ["previouslyInProfit", "Previously in profit", "bg-accent"],
  ["neverObservedInProfit", "Never observed in profit", "bg-muted"],
  ["insufficientQuoteHistory", "Insufficient quote history", "bg-divider"],
] as const;
const breakdownHeadings: Record<Breakdown, string> = {
  symbol: "Symbol", session: "Session", day: "Day", side: "Side", hour: "Entry time",
};

function routeClick(event: MouseEvent<HTMLAnchorElement>, href: string, navigate: RouteProps["navigate"]) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(href);
}

function Link({ href, navigate, children, className = "ha-link" }: {
  href: string; navigate: RouteProps["navigate"]; children: ReactNode; className?: string;
}) {
  return <a href={href} className={className} onClick={(event) => routeClick(event, href, navigate)}>{children}</a>;
}

function money(value: string | null, currency: string, signed = false) {
  if (value === null || !Number.isFinite(Number(value))) return "Unavailable";
  return new Intl.NumberFormat(undefined, {
    style: "currency", currency, signDisplay: signed ? "exceptZero" : "auto",
  }).format(Number(value));
}

function levelPercent(value?: string | null) {
  return value == null || !Number.isFinite(Number(value)) ? "—" : Number(value).toFixed(1) + "%";
}

function percent(value: string | null) {
  return value === null ? "Unavailable" : new Intl.NumberFormat(undefined, {
    style: "percent", maximumFractionDigits: 1,
  }).format(Number(value));
}

function scopeQuery(search: URLSearchParams, scope?: Scope) {
  const query = new URLSearchParams();
  const values = {
    from: scope?.from ?? search.get("from"),
    to: scope?.to ?? search.get("to"),
    tz: scope?.zone ?? search.get("tz"),
  };
  for (const [name, value] of Object.entries(values)) {
    if (value) query.set(name, value);
  }
  return query;
}

function activityHref(props: RouteProps, scope: Scope, tab: "closed" | "deals", filter?: [string, string], accountId = props.account.accountId) {
  const query = scopeQuery(props.search, scope);
  query.set("tab", tab);
  if (filter) query.set(...filter);
  return accountUrl(accountId, "activity", query);
}

function amountTone(value: string | null) {
  if (value === null || Number(value) === 0) return "";
  return Number(value) < 0 ? "text-danger" : "text-[var(--analytics-success)]";
}

function SectionToggle({ title, description }: { title: string; description?: string }) {
  return (
    <summary className="w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden">
      <span className="flex items-center gap-2 text-xl font-bold">
        {title}
        <Plus size={17} className="shrink-0 group-open/section:hidden" aria-hidden="true" />
        <Minus size={17} className="hidden shrink-0 group-open/section:block" aria-hidden="true" />
      </span>
      {description && <span className="mt-(--space-title-caption) block text-[13px] text-muted">{description}</span>}
    </summary>
  );
}

function Unavailable({ children }: { children: ReactNode }) {
  return <p className="text-[13px] leading-relaxed text-muted">{children}</p>;
}

function LossDistribution({ kind, rows, scope, route, loading, estimated = false }: {
  kind: "giveback" | "timeInProfit"; rows?: LossBand[]; scope: Scope; route: RouteProps; loading: boolean; estimated?: boolean;
}) {
  const title = kind === "giveback" ? "Giveback from peak" : "Time in profit";
  const total = rows?.reduce((count, row) => count + row.positionIds.length, 0) ?? 0;
  return (
    <section className="min-w-0 space-y-(--space-sub-heading) lg:pr-3">
      <header className="flex items-baseline justify-between gap-3">
        <h3 className={`${sectionTitle} flex items-center gap-1.5`}>
          {title}
          {estimated && <Tooltip text="Includes estimates from recorded quotes." className="text-muted"><Info size={14} role="img" aria-label="More information" /></Tooltip>}
        </h3>
        {total > 0 && <span className="shrink-0 text-xs text-muted">{total} {total === 1 ? "position" : "positions"}</span>}
      </header>
      {rows && total > 0 ? (
        <ul className="grid grid-cols-[max-content_minmax(0,1fr)_auto] gap-x-3">
          {rows.map(({ key, label, positionIds }) => (
            <li key={key} className="col-span-3 grid min-h-11 grid-cols-subgrid items-center border-t border-divider text-xs first:border-t-0">
              {positionIds.length ? (
                <Link href={activityHref(route, scope, "closed", ["cohort", kind + ":" + key])} navigate={route.navigate} className="ha-link min-w-0">
                  <span className="whitespace-nowrap">{label}</span><ArrowUpRight size={12} className="shrink-0" aria-hidden="true" />
                </Link>
              ) : <span className="whitespace-nowrap text-muted">{label}</span>}
              <span className="h-[5px] overflow-hidden rounded-full bg-divider" aria-hidden="true">
                <span className="block h-full rounded-full bg-muted" style={{ width: `${positionIds.length / total * 100}%` }} />
              </span>
              <strong className="tabular-nums">{positionIds.length}</strong>
            </li>
          ))}
        </ul>
      ) : <Unavailable>{loading ? "Checking quote evidence…" : "No closed losses have enough quote evidence for this distribution."}</Unavailable>}
    </section>
  );
}

function groupPoints(points: Point[], frame: Frame, zone: string) {
  if (frame === "execution") return points;
  const label = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, year: "numeric", month: "2-digit", ...(frame === "day" ? { day: "2-digit" } : {}),
  });
  const buckets = new Map<string, Point>();
  for (const point of points) buckets.set(label.format(new Date(point.at)), point);
  return [...buckets.values()];
}

function CumulativeTable({ points, frame, currency, zone, timestamp }: { points: { at: string; cumulativeNet: string }[]; frame: string; currency: string; zone: string; timestamp: Intl.DateTimeFormat }) {
  const sorted = useTableSort(points, { at: (point) => Date.parse(point.at), net: (point) => Number(point.cumulativeNet) });
  return <table className={table}>
    <caption className="sr-only">Cumulative realized P&amp;L values · {zone}</caption>
    <thead><tr>
      <SortTh id="at" className="text-left" label={frame === "execution" ? "Booked at" : "Period end observation"} sort={sorted.sort} onSort={sorted.onSort} />
      <SortTh id="net" className="text-left" label="Cumulative realized P&amp;L" sort={sorted.sort} onSort={sorted.onSort} />
    </tr></thead>
    <tbody>{sorted.rows.map((point, i) => (
      <tr key={`${point.at}-${i}`}><td><time dateTime={point.at}>{timestamp.format(new Date(point.at))}</time></td><td className={`text-left tabular-nums ${amountTone(point.cumulativeNet)}`}>{money(point.cumulativeNet, currency, true)}</td></tr>
    ))}</tbody>
  </table>;
}

function DailyTable({ rows, dayLabel, currency }: { rows: { at: string; net: number }[]; dayLabel: Intl.DateTimeFormat; currency: string }) {
  const sorted = useTableSort(rows, { day: (row) => Date.parse(row.at), net: (row) => row.net });
  return <table className={table}>
    <caption className="sr-only">Booked net P&amp;L by trading day</caption>
    <thead><tr>
      <SortTh id="day" className="text-left" label="Day" sort={sorted.sort} onSort={sorted.onSort} />
      <SortTh id="net" className="text-left" label="Net P&amp;L" sort={sorted.sort} onSort={sorted.onSort} />
    </tr></thead>
    <tbody>{sorted.rows.map((row) => (
      <tr key={row.at}><th scope="row" className="text-left">{dayLabel.format(new Date(row.at))}</th><td className={`text-left tabular-nums ${amountTone(String(row.net))}`}>{money(String(row.net), currency, true)}</td></tr>
    ))}</tbody>
  </table>;
}

/** Opens the chart's table as its own page in a new tab, a sub-page of this one, so the table has the whole width. */
function ChartDataLink({ kind }: { kind: string }) {
  const href = window.location.pathname.replace(/\/+$/, "") + "/" + kind + window.location.search;
  return <a className="ha-link ml-auto w-fit" href={href} target="_blank" rel="noopener">View data table<ArrowUpRight size={12} aria-hidden="true" /></a>;
}

function HistoryChart({ points, currency, scope, frame, complete }: { points: Point[]; currency: string; scope: Scope; frame: Frame; complete: boolean }) {
  const id = useId();
  const usable = points.filter((point) => Number.isFinite(Number(point.cumulativeNet)));
  if (!usable.length) return <Unavailable>No booked trading results to chart in this range.</Unavailable>;
  const values = usable.map((point) => Number(point.cumulativeNet));
  const minimum = values.reduce((min, value) => Math.min(min, value), 0);
  const maximum = values.reduce((max, value) => Math.max(max, value), 0);
  const step = (maximum - minimum) / 5 || 1;
  const magnitude = 10 ** Math.floor(Math.log10(step));
  const interval = Math.max(0.01, [1, 2, 2.5, 5, 10].find((value) => value * magnitude >= step)! * magnitude);
  const low = Math.floor(minimum / interval) * interval;
  const high = Math.max(Math.ceil(maximum / interval) * interval, low + 5 * interval);
  const ticks = Array.from({ length: Math.round((high - low) / interval) + 1 }, (_, index) => low + index * interval);
  const axisLabel = new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: interval < 1 ? 2 : 0, minimumFractionDigits: 0 });
  const firstAt = Date.parse(usable[0].at);
  const lastAt = Date.parse(usable[usable.length - 1].at);
  const from = scope.from ? Date.parse(scope.from) : firstAt;
  const beginAt = complete && Number.isFinite(from) ? Math.min(from, firstAt) : firstAt;
  const duration = lastAt - beginAt;
  const span = high - low || 1;
  const y = (value: number) => 184 - (value - low) * 167 / span;
  const x = (at: number) => duration ? (at - beginAt) / duration * 760 : 0;
  const xCount = duration ? Math.min(frame === "execution" ? 6 : usable.length + Number(complete), 6) : 1;
  const xLabels = Array.from({ length: xCount }, (_, index) => {
    if (index === 0 && complete) return { at: beginAt, label: "Start" };
    const at = xCount > 1 ? beginAt + duration * index / (xCount - 1) : lastAt;
    const format = frame === "execution" && duration < 86_400_000
      ? { hour: "numeric", minute: "2-digit" } as const
      : { month: "short", day: "numeric" } as const;
    return { at, label: new Intl.DateTimeFormat(undefined, { ...format, timeZone: scope.zone }).format(at) };
  });
  const paths = usable.map((point, index) => {
    const at = x(Date.parse(point.at));
    return index > 0 || complete ? `H${at} V${y(values[index])}` : `M${at} ${y(values[index])}`;
  }).join(" ");
  const path = complete ? `M0 ${y(0)} ${paths}` : paths;
  const timestamp = new Intl.DateTimeFormat(undefined, {
    timeZone: scope.zone, dateStyle: "medium", ...(frame === "execution" ? { timeStyle: "short" } : {}),
  });
  return (
    <div className="space-y-(--space-sub-heading)">
      <p className="flex items-center gap-2 text-xs font-semibold text-muted"><span className="h-[3px] w-4 rounded bg-[var(--analytics-chart-accent)]" aria-hidden="true" />{complete ? "Period total" : "Observed total"} <strong className="text-accent">{money(usable[usable.length - 1].cumulativeNet, currency, true)}</strong></p>
      <div className="mr-2 ml-13 sm:mr-5 sm:ml-15">
        <div className="relative">
        <svg viewBox="0 0 760 202" preserveAspectRatio="none" role="img" aria-labelledby={id} className="h-44 w-full text-[var(--analytics-chart-accent)] sm:h-[218px]">
          <title id={id}>Cumulative realized profit and loss in {currency} by {frame}</title>
          {ticks.map((value) => <line key={value} x1="0" x2="760" y1={y(value)} y2={y(value)} stroke={Math.abs(value) < interval / 100 ? "var(--analytics-muted)" : "var(--analytics-chart-grid)"} strokeDasharray={Math.abs(value) < interval / 100 ? undefined : "3 5"} vectorEffect="non-scaling-stroke" />)}
          {duration > 0 && <path d={`${path} V${y(0)} H0 Z`} fill="currentColor" fillOpacity=".12" />}
          <path d={path} stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" fill="none" vectorEffect="non-scaling-stroke" />
          {!duration && <circle cx="3" cy={y(values[values.length - 1])} r="3" fill="currentColor" />}
        </svg>
        {ticks.map((value) => <span key={value} className="absolute right-full mr-2 -translate-y-1/2 text-right text-[11px] whitespace-nowrap tabular-nums text-muted sm:text-xs" style={{ top: `${y(value) / 202 * 100}%` }} aria-hidden="true">{axisLabel.format(value)}</span>)}
        </div>
        <div className="relative h-5 text-xs text-muted">
          {xLabels.map(({ at, label }, index) => <span key={at} className={`absolute whitespace-nowrap ${index > 0 && index < xLabels.length - 1 ? "hidden min-[560px]:inline" : ""}`} style={{ left: `${x(at) / 760 * 100}%`, transform: index === 0 ? undefined : index === xLabels.length - 1 ? "translateX(-100%)" : "translateX(-50%)" }}>{label}</span>)}
        </div>
      </div>
      <ChartDataLink kind="cumulative" />
    </div>
  );
}

// Quote history is read in the background after launch and each refresh; refetch the loss analysis once it lands.
function useQuoteBackfill(accountId: string) {
  const [done, setDone] = useState(0);
  const running = useRef(false);
  useEffect(() => {
    let stopped = false;
    const poll = () => get<{ running: boolean }>(accountApi(accountId, "quote-backfill")).then((status) => {
      if (stopped) return;
      if (running.current && !status.running) setDone((count) => count + 1);
      running.current = status.running;
    }, () => undefined);
    void poll();
    const timer = setInterval(poll, 2000);
    return () => { stopped = true; clearInterval(timer); };
  }, [accountId]);
  return done;
}

export function Overview(props: RouteProps) {
  const { account, search, navigate, revision } = props;
  const report = useResource<OverviewReport>(accountApi(account.accountId, "overview", scopeQuery(search)), revision);
  const data = report.data;
  const [summaryOpen, setSummaryOpen] = useSectionOpen("overview", "summary");
  const [lossesOpen, setLossesOpen] = useSectionOpen("overview", "losses");
  const [riskOpen, setRiskOpen] = useSectionOpen("overview", "risk");
  const [breakdownOpen, setBreakdownOpen] = useSectionOpen("overview", "breakdown");
  const [patternsOpen, setPatternsOpen] = useSectionOpen("overview", "patterns");
  const backfilled = useQuoteBackfill(account.accountId);
  const cohorts = useResource<LossAnalysis>(
    (lossesOpen || summaryOpen) && (data?.lossCount || data?.closedCount) ? accountApi(account.accountId, "loss-analysis", scopeQuery(search, data.scope)) : null,
    revision + backfilled,
  );
  const reportId = useId();
  const allCollapsed = !summaryOpen && !lossesOpen && !riskOpen && !breakdownOpen && !patternsOpen;
  const frame = timeframes.find(({ value }) => value === search.get("timeframe"))?.value ?? "day";
  const breakdown = breakdownTabs.find(({ id }) => id === search.get("breakdown"))?.id ?? "symbol";
  const breakdownRows = useTableSort(data?.breakdowns[breakdown] ?? [], {
    label: (row) => row.label, closed: (row) => row.closedCount, wins: (row) => row.wins, losses: (row) => row.losses, winRate: (row) => row.winRate == null ? null : Number(row.winRate), net: (row) => row.net == null ? null : Number(row.net),
  }, null, ["label"]);
  const compareQuery = scopeQuery(search, data?.scope);
  compareQuery.append("account", account.accountId);

  function selectView(name: string, value: string) {
    const next = new URLSearchParams(search);
    next.set(name, value);
    navigate(accountUrl(account.accountId, "overview", next), true);
  }

  function toggleSections() {
    setSummaryOpen(allCollapsed);
    setLossesOpen(allCollapsed);
    setRiskOpen(allCollapsed);
    setBreakdownOpen(allCollapsed);
    setPatternsOpen(allCollapsed);
  }

  const counts = cohortLabels.map(([key]) => cohorts.data?.cohorts[key]?.length ?? (data?.closedCoverage === "available" && !data.lossCount ? 0 : null));
  const days = data ? groupPoints(data.series, "day", data.scope.zone) : [];
  const dayLabel = new Intl.DateTimeFormat(undefined, { timeZone: data?.scope.zone, dateStyle: "medium" });

  return (
    <div>
      <header className="flex flex-wrap items-center justify-between gap-4 pb-(--space-page-title)">
        <div>
          <h1 aria-label="Account overview" className="text-2xl font-bold tracking-tight sm:text-[32px]">
            <button type="button" className="inline-flex cursor-pointer items-center gap-2" aria-controls={reportId} aria-expanded={!allCollapsed} aria-label={`Account overview. ${allCollapsed ? "Expand all sections" : "Collapse all sections"}`} disabled={!data} onClick={toggleSections}>
              Account overview {allCollapsed ? <Plus size={19} aria-hidden="true" /> : <Minus size={19} aria-hidden="true" />}
            </button>
          </h1>
          <p className="mt-(--space-title-caption) wrap-break-word text-base text-muted">{[account.label, account.server === account.label ? null : account.server, account.currency, data?.equity != null ? `${money(data.equity, account.currency)} equity` : null].filter(Boolean).join(" · ")}</p>
        </div>
        <Link className={reportButton} navigate={navigate} href={accountUrl(account.accountId, "compare", compareQuery)}><ChartNoAxesColumn size={15} aria-hidden="true" />Compare accounts</Link>
      </header>
      {report.error && <p className="ha-notice ha-error mb-(--space-item)" role="alert">{report.error}{data && " Showing the previous report."}</p>}
      {!data && report.loading && <p role="status" className="border-t border-divider py-(--space-section-half) text-sm text-muted">Loading account performance…</p>}
      {data && (
        <div id={reportId}>
          {data.state !== "available" && <p className="ha-notice mb-(--space-item) text-muted" role="status">{statusText[data.state]}</p>}
          <details open={summaryOpen} className={`group/section ${section}`} onToggle={(event) => setSummaryOpen(event.currentTarget.open)}>
            <SectionToggle title="Summary" />
            <div className="mt-(--space-heading-content) space-y-(--space-item)">
              <dl className="grid gap-(--space-item) sm:grid-cols-2 lg:grid-cols-3">
                <Metric label="Net P&L" value={money(data.realizedNet, data.currency, true)} tone={Number(data.realizedNet) > 0 ? "positive" : Number(data.realizedNet) < 0 ? "negative" : "neutral"} />
                <Metric label="Max drawdown" value={percent(data.maxDrawdown)} help="Largest peak-to-trough decline of the booked account balance in the selected period. Floating profit and loss on open positions is not included." />
                <Metric label="Open exposure" value={money(data.openExposure, data.currency)} />
                <Metric label="Closed positions" value={data.closedCount === null ? "Unavailable" : String(data.closedCount)} />
                <Metric label="Win rate" value={percent(data.winRate)} help="Share of closed positions with known net results that closed in profit." />
                {cohorts.data?.lifetime?.count ? <>
                  <Metric label="Avg. time in profit" value={(cohorts.data.lifetime.averageProfitSeconds! / 3600).toFixed(1) + " h"} caption={Math.round(cohorts.data.lifetime.averageProfitShare! * 100) + "% of position lifetime"}
                    help={`Average across ${cohorts.data.lifetime.count} closed positions with quote coverage.`} />
                  <Metric label="Avg. time in loss" value={(cohorts.data.lifetime.averageLossSeconds! / 3600).toFixed(1) + " h"} caption={Math.round(cohorts.data.lifetime.averageLossShare! * 100) + "% of position lifetime"}
                    help={`Average across ${cohorts.data.lifetime.count} closed positions with quote coverage.`} />
                </> : null}
                {cohorts.data?.lifetime?.averageTakeProfitPercent != null && <Metric label="Avg. progress to take profit" value={cohorts.data.lifetime.averageTakeProfitPercent.toFixed(1).replace(/\.0$/, "") + "%"}
                  caption={`${cohorts.data.lifetime.takeProfitCount} positions`}
                  help="How much of the distance from entry to take profit the price covered at its closest, averaged over closed positions with a take profit. 100% means it was reached." />}
                {cohorts.data?.lifetime?.averageStopLossPercent != null && <Metric label="Avg. progress to stop loss" value={cohorts.data.lifetime.averageStopLossPercent.toFixed(1).replace(/\.0$/, "") + "%"}
                  caption={`${cohorts.data.lifetime.stopLossCount} positions`}
                  help="How much of the distance from entry to stop loss the price covered at its closest, averaged over closed positions with a stop loss. Positions closed by their stop count as 100%." />}
              </dl>
              <div className="space-y-(--space-item)">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-xl font-semibold">Cumulative realized P&amp;L</h3>
                      <Tooltip text={`Booked trading results · ${data.scope.zone} · ${data.currency}`} className="text-muted"><Info size={14} role="img" aria-label="More information" /></Tooltip>
                    </div>
                  </div>
                  <Dropdown id="overview-chart-timeframe" className="min-w-44" label="Timeframe" options={timeframes} value={frame} onValueChange={(value) => selectView("timeframe", value)} />
                </div>
                <HistoryChart points={groupPoints(data.series, frame, data.scope.zone)} currency={data.currency} scope={data.scope} frame={frame} complete={data.source.completeForScope} />
              </div>
            </div>
          </details>

          <details open={lossesOpen} onToggle={(event) => setLossesOpen(event.currentTarget.open)} className={`group/section ${section}`}>
            <SectionToggle title="Did losing positions ever trade in profit?" description={lossesOpen && data.closedCoverage !== "available" && !data.knownCount ? "Closed-position results are unavailable." : undefined} />
            <div className="mt-(--space-heading-content) space-y-(--space-item)">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[13px] text-muted">Valuation of the path to exit requires quote coverage.</p>
                <Link href={activityHref(props, data.scope, "closed", ["result", "loss"])} navigate={navigate} className={quietLink}>View loss analysis<ArrowRight size={14} aria-hidden="true" /></Link>
              </div>
              <div className="flex h-[7px] gap-[3px] overflow-hidden rounded-sm bg-inset" aria-hidden="true">
                {cohortLabels.map(([key, , color], index) => counts[index] ? <span key={key} className={color} style={{ flex: counts[index] }} /> : null)}
              </div>
              <div className="grid gap-(--space-item) md:grid-cols-2">
                {cohortLabels.map(([key, label], index) => {
                  const count = counts[index];
                  if (key === "insufficientQuoteHistory" && count === 0) return null;
                  return (
                    <div key={key} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-[10px] bg-inset px-4 py-4">
                      <h3 className="text-sm font-semibold">{label} <span className="font-normal text-muted">({count === null ? cohorts.loading ? "checking quote evidence…" : "coverage unavailable" : `${count} ${count === 1 ? "position" : "positions"}`})</span></h3>
                      {count ? <Link href={activityHref(props, data.scope, "closed", ["cohort", key])} navigate={navigate} className={quietLink}>View {count} {count === 1 ? "position" : "positions"}<ArrowRight size={14} aria-hidden="true" /></Link> : null}
                    </div>
                  );
                })}
              </div>
              {cohorts.error && <p role="status" className="text-[13px] text-danger">Could not load quote evidence for this range.</p>}
              <div className="grid gap-(--space-item) lg:grid-cols-2">
                <LossDistribution kind="giveback" estimated={!!cohorts.data?.coverage?.estimated} rows={cohorts.data?.giveback} scope={data.scope} route={props} loading={cohorts.loading} />
                <div className="min-w-0 lg:border-l lg:border-divider lg:pl-6">
                  <LossDistribution kind="timeInProfit" estimated={!!cohorts.data?.coverage?.estimated} rows={cohorts.data?.timeInProfit} scope={data.scope} route={props} loading={cohorts.loading} />
                </div>
              </div>
            </div>
          </details>
          <details open={riskOpen} onToggle={(event) => setRiskOpen(event.currentTarget.open)} className={`group/section ${section}`}>
            <SectionToggle title="Risk and returns" />
            <div className="mt-(--space-heading-content) grid gap-(--space-item)">
              <div className="min-w-0 space-y-(--space-sub-heading)">
                <h3 className={sectionTitle}>Key metrics</h3>
                <div className="grid min-w-0 gap-(--space-item) xl:grid-cols-2">
                  <KeyMetrics label="Return metrics" rows={[
                    ["Win rate", percent(data.winRate)],
                    ["Profit factor", data.profitFactor === null ? "Unavailable" : Number(data.profitFactor).toFixed(2)],
                    ["Expectancy", money(data.expectancy ?? null, data.currency, true)],
                    ["Average win", money(data.averageWin ?? null, data.currency, true)],
                    ["Average loss", money(data.averageLoss ?? null, data.currency, true)],
                    ["Closed-position net", money(data.closedNet, data.currency, true)],
                  ]} />
                  <KeyMetrics label="Risk metrics" rows={[
                    ["Average drawdown", "Unavailable"],
                    ["Longest recovery", "Unavailable"],
                    ["Recovery factor", "Unavailable"],
                    ["Average reward/risk", "Unavailable"],
                    ["Current win streak", "Unavailable"],
                    ["Best win streak", "Unavailable"],
                  ]} />
                </div>
              </div>
              <div className="col-span-full space-y-(--space-sub-heading) border-t border-divider pt-(--space-item)">
                <h3 className={sectionTitle}>Net P&amp;L by trading day</h3>
                {days.length ? <DailyNet days={days} currency={data.currency} dayLabel={dayLabel} /> : <Unavailable>No booked trading results to chart in this range.</Unavailable>}
              </div>
              <div className="col-span-full space-y-(--space-sub-heading) border-t border-divider pt-(--space-item)">
                <h3 className={sectionTitle}>Daily max drawdown</h3>
                <Unavailable>Drawdown requires a covered equity series.</Unavailable>
              </div>
            </div>
          </details>

          <details open={breakdownOpen} onToggle={(event) => setBreakdownOpen(event.currentTarget.open)} className={`group/section ${section}`}>
            <SectionToggle title="Performance breakdown" />
            <div className="mt-(--space-heading-content) space-y-(--space-item)">
              <SegmentedControl label="Group performance by" items={breakdownTabs.map(({ id, label }) => ({ value: id, label }))} value={breakdown} onValueChange={(value) => selectView("breakdown", value)} />
              {data.breakdowns[breakdown].length ? (
                <ScrollTable>
                  <table className={table}>
                    <caption className="sr-only">Closed-position performance grouped {breakdownTabs.find(({ id }) => id === breakdown)?.label.toLowerCase()}</caption>
                    <thead><tr>
                      <SortTh id="label" className="text-left" label={<>{breakdownHeadings[breakdown]}{breakdown === "hour" && ` (${data.scope.zone})`}</>} sort={breakdownRows.sort} onSort={breakdownRows.onSort} />
                      <SortTh id="closed" className="text-left" label="Closed" sort={breakdownRows.sort} onSort={breakdownRows.onSort} />
                      <SortTh id="wins" className="text-left" label="Won" sort={breakdownRows.sort} onSort={breakdownRows.onSort} />
                      <SortTh id="losses" className="text-left" label="Lost" sort={breakdownRows.sort} onSort={breakdownRows.onSort} />
                      <SortTh id="winRate" className="text-left" label="Win rate" sort={breakdownRows.sort} onSort={breakdownRows.onSort} />
                      <SortTh id="net" className="text-left" label="Net P&amp;L" sort={breakdownRows.sort} onSort={breakdownRows.onSort} />
                    </tr></thead>
                    <tbody>{breakdownRows.rows.map((row) => (
                      <tr key={row.key}>
                        <td><Link href={activityHref(props, data.scope, "closed", [breakdown, row.key])} navigate={navigate}>{row.label}<ArrowUpRight size={14} aria-hidden="true" /></Link></td>
                        <td className="text-left tabular-nums">{row.closedCount}</td>
                        <td className="text-left tabular-nums">{row.wins}</td>
                        <td className="text-left tabular-nums">{row.losses}</td>
                        <td className="text-left tabular-nums">{percent(row.winRate)}</td>
                        <td className={`text-left tabular-nums ${amountTone(row.net)}`}>{money(row.net, data.currency, true)}{row.knownCount < row.closedCount && <span className="ml-2 text-xs text-muted">Partial</span>}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </ScrollTable>
              ) : <Unavailable>No closed-position breakdown is available for this range.</Unavailable>}
            </div>
          </details>

          <details open={patternsOpen} onToggle={(event) => setPatternsOpen(event.currentTarget.open)} className={`group/section ${section}`}>
            <SectionToggle title="Position patterns" />
            {data.positionPatterns ? <PositionPatternRows props={props} data={data} patterns={data.positionPatterns} />
              : <p className="mt-(--space-heading-content) text-sm text-muted">Position patterns are unavailable for this report.</p>}
          </details>
        </div>
      )}
    </div>
  );
}

function PatternBars({ items, losses }: { items: PatternBucket[]; losses?: boolean }) {
  const total = items.reduce((count, item) => count + item.count, 0);
  // The label column is as wide as the longest label (never wraps); the bars shrink to fill the rest.
  return <ul className="grid grid-cols-[max-content_minmax(0,1fr)_auto] gap-x-3 gap-y-4">
    {items.map((item) => <li key={item.key} className="col-span-3 grid grid-cols-subgrid items-center text-xs">
      <span className="whitespace-nowrap text-muted">{item.label}</span>
      <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-inset">
        <span className={`block h-full rounded-full ${losses && item.key.includes("minus") ? "bg-danger" : "bg-[var(--analytics-chart-accent)]"}`} style={{ width: `${total ? item.count * 100 / total : 0}%` }} />
      </span>
      <strong className="w-7 text-right tabular-nums">{item.count.toLocaleString()}</strong>
    </li>)}
  </ul>;
}

function PositionPatternRows({ props, data, patterns }: { props: RouteProps; data: OverviewReport; patterns: PositionPatterns }) {
  const { holdingTime, pnl, sizeVsPnl, best, worst, dailyConsistency, coverage } = patterns;
  const sectionStyle = "grid min-w-0 content-start gap-(--space-sub-heading)";
  const viewPositions = activityHref(props, data.scope, "closed");
  const link = <Link href={viewPositions} navigate={props.navigate} className="ha-link w-fit">View positions<ArrowUpRight size={12} aria-hidden="true" /></Link>;
  const extremes = [{ label: "Best", row: best[0] }, { label: "Worst", row: worst[0] }];
  const rate = dailyConsistency.positiveDayRate;

  return <div className="mt-(--space-heading-content) grid gap-(--space-item)">
    <div className="grid gap-(--space-item) lg:grid-cols-2">
      <section className={sectionStyle}>
        <h3 className={sectionTitle}>Holding time</h3>
        {coverage.holdingTime === "unavailable" || !holdingTime.some(({ count }) => count > 0)
          ? <p className="text-xs text-muted">Holding time is unavailable for this range.</p>
          : <>
            <p className="text-xs text-muted">Share of {holdingTime.reduce((n, item) => n + item.count, 0).toLocaleString()} closed positions{coverage.holdingTime !== "available" ? " with known holding time" : ""}</p>
            <PatternBars items={holdingTime} />
            {link}
          </>}
      </section>
      <section className={`${sectionStyle} border-t border-divider pt-(--space-item) lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5`}>
        <h3 className={sectionTitle}>Size vs. P&amp;L</h3>
        {coverage.sizeVsPnl === "unavailable" || !sizeVsPnl.some(({ count }) => count > 0)
          ? <p className="text-xs text-muted">Observed position size and P&amp;L are unavailable for this range.</p>
          : <>
            <ScrollTable>
              <table className={table}>
                <caption className="sr-only">Closed positions grouped by peak observed lots</caption>
                <thead><tr><th scope="col" className="text-left">Peak observed lots</th><th scope="col" className="text-left">Closed</th><th scope="col" className="text-left whitespace-nowrap">Net P&amp;L</th></tr></thead>
                <tbody>{sizeVsPnl.map(({ label, count, knownCount, net }) => <tr key={label}>
                  <th scope="row" className="text-left whitespace-nowrap">{label}</th>
                  <td className="text-left tabular-nums">{count}</td>
                  <td className={`text-left tabular-nums whitespace-nowrap ${amountTone(net)}`}>{count ? money(net, data.currency, true) : "—"}{knownCount < count && <span className="ml-2 text-xs text-muted">Partial</span>}</td>
                </tr>)}</tbody>
              </table>
            </ScrollTable>
            {link}
          </>}
      </section>
    </div>
    <section className={`${sectionStyle} border-t border-divider pt-(--space-item)`}>
      <h3 className={sectionTitle}>Position P&amp;L</h3>
      {coverage.pnl === "unavailable" || !pnl.some(({ count }) => count > 0)
        ? <p className="text-xs text-muted">Position P&amp;L is unavailable for this range.</p>
        : <>
          <p className="text-xs text-muted">Share of {pnl.reduce((n, item) => n + item.count, 0).toLocaleString()} closed positions{coverage.pnl !== "available" ? " with known P&L" : ""} · {data.currency}</p>
          <PatternBars items={pnl} losses />
          {link}
        </>}
    </section>
    <div className="grid gap-(--space-item) border-t border-divider pt-(--space-item) lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-(--space-item)">
      <section className={sectionStyle}>
        <h3 className={sectionTitle}>Daily consistency</h3>
        {dailyConsistency.activeDays ? <>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <strong className="text-2xl font-bold tabular-nums">{dailyConsistency.positiveDays} of {dailyConsistency.activeDays} days</strong>
            <span className="text-xs text-muted">{rate === null ? "Known profitable days" : `${percent(rate)} of active days closed in profit`}</span>
          </div>
          {rate !== null
            ? <span className="h-2 overflow-hidden rounded-full bg-inset" aria-hidden="true"><span className="block h-full rounded-full bg-[var(--analytics-chart-accent)]" style={{ width: `${Number(rate) * 100}%` }} /></span>
            : dailyConsistency.unknownDays > 0 && <p className="text-xs text-muted">Some active days have incomplete P&amp;L.</p>}
        </> : <p className="text-xs text-muted">No closed positions to measure in this range.</p>}
      </section>
      <section className={`${sectionStyle} border-t border-divider pt-(--space-item) lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5`}>
        <h3 className={sectionTitle}>Best and worst positions</h3>
        {extremes.some(({ row }) => row) ? <ScrollTable>
          <table className={table}>
            <thead><tr>{["Rank", "Symbol", "Position ID", "Net P&L", "SL progress", "TP progress", "Action"].map((label) => <th key={label} scope="col" className="text-left whitespace-nowrap">{label}</th>)}</tr></thead>
            <tbody>{extremes.map(({ label, row }) => row && <tr key={label}>
              <th scope="row" className="text-left">{label}</th>
              <td>{row.symbol ?? "—"}</td>
              <td className="tabular-nums">#{row.positionId}</td>
              <td className={`tabular-nums whitespace-nowrap ${amountTone(row.netRealized)}`}>{money(row.netRealized, data.currency, true)}</td>
              <td className="tabular-nums">{levelPercent(row.slPercent)}</td>
              <td className="tabular-nums">{levelPercent(row.tpPercent)}</td>
              <td className="whitespace-nowrap"><Link href={accountUrl(props.account.accountId, "positions", scopeQuery(props.search, data.scope), row.positionId)} navigate={props.navigate} className="ha-link">Open position<ArrowUpRight size={12} aria-hidden="true" /></Link></td>
            </tr>)}</tbody>
          </table>
        </ScrollTable> : <p className="text-xs text-muted">No realized position results to rank in this range.</p>}
      </section>
    </div>
  </div>;
}

function sharedRanges(rows: Comparison[]) {
  if (!rows.length) return [];
  return rows.slice(1).reduce<Range[]>((shared, row) => shared.flatMap((a) => row.source.coveredRanges.flatMap((b) => {
    const from = a.from > b.from ? a.from : b.from;
    const to = a.to < b.to ? a.to : b.to;
    return from < to ? [{ from, to }] : [];
  })), rows[0].source.coveredRanges);
}

function KeyMetrics({ label, rows }: { label: string; rows: [string, string][] }) {
  return (
    <ScrollTable>
      <table className={table}>
        <caption className="sr-only">{label}</caption>
        <thead><tr><th scope="col" className="text-left">Metric</th><th scope="col" className="text-left">Value</th></tr></thead>
        <tbody>{rows.map(([name, value]) => <tr key={name}><th scope="row" className="text-left font-medium! text-foreground!">{name}</th><td className="text-left tabular-nums">{value}</td></tr>)}</tbody>
      </table>
    </ScrollTable>
  );
}

function DailyNet({ days, currency, dayLabel }: { days: Point[]; currency: string; dayLabel: Intl.DateTimeFormat }) {
  const daily = days.map((point, index) => Number(point.cumulativeNet) - (index ? Number(days[index - 1].cumulativeNet) : 0));
  const max = daily.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0) || 1;
  const gap = 760 / days.length;
  const width = Math.min(gap * 0.65, 28);
  return (
    <div className="space-y-(--space-item)">
      <svg viewBox="0 0 760 154" preserveAspectRatio="none" className="h-36 w-full" role="img" aria-label="Booked net profit and loss by trading day">
        <line x1="0" x2="760" y1="78" y2="78" stroke="var(--analytics-muted)" vectorEffect="non-scaling-stroke" />
        {daily.map((value, index) => {
          const height = Math.abs(value) / max * 66;
          return <rect key={days[index].at} x={gap * (index + 0.5) - width / 2} y={value < 0 ? 78 : 78 - height} width={width} height={height} rx="2" fill={value < 0 ? "var(--analytics-danger)" : "var(--analytics-accent)"}><title>{dayLabel.format(new Date(days[index].at))} · {money(String(value), currency, true)}</title></rect>;
        })}
      </svg>
      <div className="flex justify-between gap-3 text-xs text-muted">
        <time dateTime={days[0].at}>{dayLabel.format(new Date(days[0].at))}</time>
        {days.length > 1 && <time dateTime={days.at(-1)?.at}>{dayLabel.format(new Date(days[days.length - 1].at))}</time>}
      </div>
      <ChartDataLink kind="daily" />
    </div>
  );
}

const compareColors = ["var(--analytics-chart-accent)", "var(--analytics-chart-secondary)", "var(--analytics-success)", "var(--analytics-danger)"];

function ComparisonChart({ rows, normalized, frame, accountLabel }: {
  rows: Comparison[]; normalized: boolean; frame: Frame; accountLabel: (id: string) => string;
}) {
  if (normalized) return <Unavailable>Normalized return is available in the metrics table when opening and closing equity reconcile. An intraperiod return series is unavailable.</Unavailable>;
  if (new Set(rows.map(({ currency }) => currency)).size > 1) return <Unavailable>Accounts use different currencies. View amounts in each account’s currency below.</Unavailable>;
  const histories = rows.map((row) => ({
    ...row,
    points: groupPoints(row.series ?? [], frame, row.scope.zone)
      .filter(({ at, cumulativeNet }) => Number.isFinite(Date.parse(at)) && Number.isFinite(Number(cumulativeNet))),
  }));
  const values = histories.flatMap(({ points }) => points.map(({ cumulativeNet }) => Number(cumulativeNet)));
  if (!values.length) return <Unavailable>No booked trading results to chart in this range.</Unavailable>;
  const low = values.reduce((min, value) => Math.min(min, value), 0);
  const high = values.reduce((max, value) => Math.max(max, value), 0);
  const { from, to, zone } = rows[0].scope;
  const start = from ? Date.parse(from) : NaN;
  const end = to ? Date.parse(to) : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return <Unavailable>The comparison date range is unavailable.</Unavailable>;
  const y = (value: number) => 184 - (value - low) * 167 / (high - low || 1);
  const x = (at: string) => 760 * (Date.parse(at) - start) / (end - start);
  const axisDates = new Intl.DateTimeFormat(undefined, { timeZone: zone, month: "short", day: "numeric" });
  const tableDates = new Intl.DateTimeFormat(undefined, {
    timeZone: zone, dateStyle: "medium", ...(frame === "execution" ? { timeStyle: "short" } : {}),
  });
  const ticks = high === low ? [0] : Array.from({ length: 5 }, (_, index) => low + (high - low) * index / 4);
  const axisAmounts = new Intl.NumberFormat(undefined, { style: "currency", currency: rows[0].currency, maximumFractionDigits: 0, minimumFractionDigits: 0 });
  const labels = Array.from({ length: 6 }, (_, index) => axisDates.format(start + (end - start - 1) * index / 5));

  return (
    <div className="space-y-(--space-item)">
      <ul className="flex flex-wrap gap-x-[18px] gap-y-2 text-xs font-semibold" aria-label="Comparison chart accounts">
        {histories.map(({ accountId, currency, realizedNet }, index) => <li key={accountId} className="inline-flex items-center gap-[7px]">
          <span aria-hidden="true" className="w-4 border-t-2 border-solid" style={{ borderTopColor: compareColors[index] }} />
          <span>{accountLabel(accountId)}</span><strong className={index === 0 ? "text-accent" : undefined}>{money(realizedNet, currency, true)}</strong>
        </li>)}
      </ul>
      <div className="mr-2 ml-13 sm:mr-5 sm:ml-15">
        <div className="relative">
          <svg viewBox="0 0 760 202" preserveAspectRatio="none" role="img" aria-label={`Cumulative realized profit and loss by account in ${rows[0].currency}`} className="h-44 w-full sm:h-[218px]">
            {ticks.filter((value) => value !== 0).map((value) => <line key={value} x1="0" x2="760" y1={y(value)} y2={y(value)} stroke="var(--analytics-chart-grid)" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />)}
            <line x1="0" x2="760" y1={y(0)} y2={y(0)} stroke="var(--analytics-muted)" vectorEffect="non-scaling-stroke" />
            {histories.map(({ accountId, points, source }, index) => {
              if (!points.length) return null;
              const steps = points.map((point, pointIndex) => {
                const at = x(point.at);
                const value = y(Number(point.cumulativeNet));
                return pointIndex || source.completeForScope ? `H${at} V${value}` : `M${at} ${value}`;
              }).join(" ");
              const path = source.completeForScope ? `M0 ${y(0)} ${steps} H760` : steps;
              return points.length === 1 && !source.completeForScope
                ? <circle key={accountId} cx={x(points[0].at)} cy={y(Number(points[0].cumulativeNet))} r="3" fill={compareColors[index]} />
                : <path key={accountId} d={path} stroke={compareColors[index]} strokeWidth="2.4" fill="none" vectorEffect="non-scaling-stroke" />;
            })}
          </svg>
          {[...new Set([...ticks, 0])].map((value) => <span key={value} className="absolute right-full mr-2 -translate-y-1/2 text-[11px] whitespace-nowrap tabular-nums text-muted sm:text-xs" style={{ top: `${y(value) / 202 * 100}%` }} aria-hidden="true">{axisAmounts.format(value)}</span>)}
        </div>
        <div className="flex h-5 justify-between text-xs text-muted">
          {labels.map((label, index) => <span key={index} className={index > 0 && index < labels.length - 1 ? "hidden min-[560px]:inline" : undefined}>{index === 0 ? "Start" : label}</span>)}
        </div>
      </div>
      <ChartDataLink kind="cumulative" />
    </div>
  );
}

export function Compare(props: RouteProps) {
  const { account, accounts, search, navigate, revision } = props;
  const query = scopeQuery(search);
  const selected = [...new Set(search.getAll("account").filter((id) => accounts.some((entry) => entry.accountId === id)))].slice(0, 4);
  if (!selected.length) selected.push(account.accountId);
  for (const id of selected) query.append("account", id);
  const report = useResource<{ rows: Comparison[] }>(selected.length < 2 ? null : `/api/compare?${query}`, revision);
  const rows = report.data?.rows ?? [];
  const shared = sharedRanges(rows).sort((a, b) => (Date.parse(b.to) - Date.parse(b.from)) - (Date.parse(a.to) - Date.parse(a.from)))[0];
  const partial = rows.some(({ source }) => !source.completeForScope);
  const normalized = search.get("mode") === "normalized";
  const frame = timeframes.find(({ value }) => value === search.get("timeframe"))?.value ?? "day";
  const [draftSelected, setDraftSelected] = useState<string[] | null>(() => selected.length < 2 ? selected : null);
  const editing = draftSelected !== null;
  const editorId = useId();
  const compareBreakdowns = breakdownTabs.filter(({ id }) => id === "symbol" || id === "session" || id === "day");
  const breakdown = compareBreakdowns.find(({ id }) => id === search.get("breakdown"))?.id ?? "symbol";
  const breakdownByAccount = new Map<string, Map<string, Bucket>>();
  const buckets = new Map<string, string>();
  for (const row of rows) {
    const accountBuckets = new Map<string, Bucket>();
    for (const bucket of row.breakdowns?.[breakdown] ?? []) {
      accountBuckets.set(bucket.key, bucket);
      buckets.set(bucket.key, bucket.label);
    }
    breakdownByAccount.set(row.accountId, accountBuckets);
  }
  const metricRows: { label: string; value: (row: Comparison) => string }[] = [
    { label: "Net P&L", value: (row) => money(row.realizedNet, row.currency, true) },
    { label: "Win rate", value: (row) => percent(row.winRate ?? null) },
    { label: "Profit factor", value: (row) => row.profitFactor == null ? "Unavailable" : Number(row.profitFactor).toFixed(2) },
    { label: "Expectancy", value: (row) => money(row.expectancy ?? null, row.currency, true) },
    { label: "Max drawdown", value: (row) => percent(row.maxDrawdown ?? null) },
    { label: "Closed positions", value: (row) => row.closedCount?.toString() ?? "Unavailable" },
    { label: "Coverage", value: (row) => (row.source.status === "stale" ? "Cached · " : "") + (row.source.completeForScope ? "Full range" : row.source.coveredRanges.length ? "Partial range" : "Unavailable") },
  ];
  if (normalized) metricRows.splice(3, 0, { label: "Normalized return", value: (row) => percent(row.normalizedReturn) });
  const currencies = [...new Set(selected.map((id) => accounts.find((entry) => entry.accountId === id)?.currency).filter(Boolean))];
  const comparisonModes = [
    { value: "absolute", label: currencies.length === 1 ? `P&L · ${currencies[0]}` : "P&L" },
    { value: "normalized", label: "Return %" },
  ];

  function update(next: URLSearchParams) {
    navigate(accountUrl(account.accountId, "compare", next), true);
  }

  function applyAccounts() {
    if (!draftSelected || draftSelected.length < 2) return;
    const next = new URLSearchParams(search);
    next.delete("account");
    for (const value of draftSelected) next.append("account", value);
    update(next);
    setDraftSelected(null);
  }

  function selectView(key: string, value: string) {
    const next = new URLSearchParams(search);
    next.set(key, value);
    update(next);
  }

  function accountLabel(id: string) {
    return accounts.find((entry) => entry.accountId === id)?.label ?? "Account";
  }

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-(--space-page-title)">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={accountUrl(account.accountId, "overview", scopeQuery(search))} navigate={navigate} className={quietLink}><ArrowLeft size={14} aria-hidden="true" />Overview</Link>
          <h1 className="mt-(--space-title-caption) text-2xl font-bold tracking-tight sm:text-[32px]">Compare accounts</h1>
        </div>
        {!editing && <Button onClick={() => setDraftSelected([...selected])} aria-expanded={false} aria-controls={editorId}><ChartNoAxesColumn size={15} aria-hidden="true" />Edit accounts</Button>}
      </header>
      {!editing && <div className="flex min-w-0 flex-wrap gap-2" aria-label="Accounts in comparison">
        {selected.map((id, index) => {
          const entry = accounts.find(({ accountId }) => accountId === id);
          return entry && <span key={id} className="inline-flex max-w-full items-center gap-2 rounded-[7px] bg-inset px-2.5 py-1.5 text-xs font-semibold">
            <span className="size-2 shrink-0 rounded-full" style={{ background: compareColors[index] }} aria-hidden="true" />
            <span className="min-w-0 truncate" title={`${entry.label} · ${entry.currency}`}>{entry.label} · {entry.currency}</span>
          </span>;
        })}
      </div>}
      <div id={editorId} hidden={!editing} className="space-y-(--space-item) border-t border-divider pt-(--space-section-half)">
        <fieldset>
          <legend className="text-xl font-semibold">Choose accounts</legend>
          <div className="mt-(--space-item) grid gap-(--space-item) md:grid-cols-2">
            {accounts.map((entry) => {
              const checked = draftSelected?.includes(entry.accountId);
              return (
                <label key={entry.accountId} className="flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border border-divider p-4 has-checked:border-accent">
                  <input type="checkbox" checked={checked ?? false} disabled={!checked && draftSelected?.length === 4} onChange={() => {
                    setDraftSelected((previous) => previous?.includes(entry.accountId)
                      ? previous.filter((id) => id !== entry.accountId)
                      : [...(previous ?? []), entry.accountId]);
                  }} />
                  <span className="grid min-w-0 gap-1">
                    <strong className="font-medium wrap-break-word">{entry.label}</strong>
                    <span className="text-xs text-muted">{entry.server} · {entry.currency}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <p role="status" className="text-xs text-muted">{draftSelected?.length ?? 0} selected · Select two to four</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" disabled={(draftSelected?.length ?? 0) < 2} onClick={applyAccounts}>Apply accounts</Button>
          <Button variant="quiet" onClick={() => setDraftSelected(null)}>Cancel</Button>
        </div>
      </div>
      {!editing && selected.length < 2 && <p className="border-t border-divider py-(--space-section-half) text-sm text-muted">Select at least two accounts to compare.</p>}
      {report.error && <p role="alert" className="ha-notice ha-error mb-(--space-item)">{report.error}</p>}
      {report.loading && <p role="status" className="border-t border-divider py-(--space-section-half) text-sm text-muted">Loading comparison…</p>}
      {!editing && rows.length > 0 && (
        <>
          <CollapsibleSection scope="compare" id="chart" title={normalized ? "Cumulative realized return" : "Cumulative realized P&L"} className="min-w-0 border-t border-divider pt-(--space-section-half)">
            <div className="grid gap-(--space-item)">
            <SegmentedControl label="Comparison metric" items={comparisonModes} value={normalized ? "normalized" : "absolute"} onValueChange={(value) => selectView("mode", value)} />
            {!normalized && currencies.length === 1 && <div className="flex flex-wrap items-center justify-between gap-3">
              <Dropdown id="compare-chart-timeframe" className="min-w-44" label="Timeframe" options={timeframes} value={frame} onValueChange={(value) => selectView("timeframe", value)} />
            </div>}
            {partial && <p className="ha-notice text-muted">Some accounts only cover part of this range. {shared ? "Use a shared covered range to compare the same dates." : "These accounts have no shared covered range."}</p>}
            {partial && shared && <Button onClick={() => {
              const next = new URLSearchParams(search);
              next.set("from", shared.from);
              next.set("to", shared.to);
              update(next);
            }}>Use shared covered range</Button>}
            <ComparisonChart rows={rows} normalized={normalized} frame={frame} accountLabel={accountLabel} />
            </div>
          </CollapsibleSection>

          <CollapsibleSection scope="compare" id="metrics" title="Performance metrics" className="min-w-0 border-t border-divider pt-(--space-section-half)">
            <div className="grid min-w-0 gap-(--space-item)">
            <ScrollTable>
              <table className={comparisonTable}>
                <thead className="bg-inset"><tr><th scope="col" className="text-left">Metric</th>{rows.map((row) => <th key={row.accountId} scope="col" className="text-left whitespace-nowrap">{accountLabel(row.accountId)} · {row.currency}</th>)}</tr></thead>
                <tbody>{metricRows.map(({ label, value }) => (
                  <tr key={label}>
                    <th scope="row" className="text-left whitespace-nowrap">{label}</th>
                    {rows.map((row) => <td key={row.accountId} className={`text-left tabular-nums whitespace-nowrap ${label === "Net P&L" ? amountTone(row.realizedNet) : label === "Normalized return" ? amountTone(row.normalizedReturn) : ""}`}>{value(row)}</td>)}
                  </tr>
                ))}</tbody>
              </table>
            </ScrollTable>
            <details className="group/accounts px-5 py-2">
              <summary className="ha-button w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                Open account overview
                <Plus size={14} aria-hidden="true" className="group-open/accounts:hidden" />
                <Minus size={14} aria-hidden="true" className="hidden group-open/accounts:block" />
              </summary>
              <div className="mt-(--space-sub-heading) flex flex-wrap gap-4">
                {rows.map((row) => <Link key={row.accountId} href={accountUrl(row.accountId, "overview", scopeQuery(search, row.scope))} navigate={navigate} className={quietLink}>{accountLabel(row.accountId)}<ArrowUpRight size={12} aria-hidden="true" /></Link>)}
              </div>
            </details>
            </div>
          </CollapsibleSection>

          <CollapsibleSection scope="compare" id="breakdowns" title="Performance breakdowns" className="min-w-0 border-t border-divider pt-(--space-section-half)">
            <div className="grid min-w-0 gap-(--space-item)">
            <SegmentedControl label="Group comparison by" items={compareBreakdowns.map(({ id, label }) => ({ value: id, label }))} value={breakdown} onValueChange={(value) => selectView("breakdown", value)} />
            {buckets.size ? <ScrollTable>
              <table className={comparisonTable}>
                <thead className="bg-inset"><tr><th scope="col" className="text-left">{breakdownHeadings[breakdown]}</th>{rows.map((row) => <th scope="col" key={row.accountId} className="text-left whitespace-nowrap">{accountLabel(row.accountId)}</th>)}</tr></thead>
                <tbody>{[...buckets].map(([key, label]) => <tr key={key}>
                  <th scope="row" className="text-left whitespace-nowrap">{label}</th>
                  {rows.map((row) => {
                    const bucket = breakdownByAccount.get(row.accountId)?.get(key);
                    const net = bucket?.net ?? null;
                    return <td key={row.accountId} className={`text-left tabular-nums whitespace-nowrap ${amountTone(net)}`}>{bucket ? <><Link href={activityHref(props, row.scope, "closed", [breakdown, key], row.accountId)} navigate={navigate}>{money(net, row.currency, true)}<ArrowUpRight size={14} aria-hidden="true" /></Link>{bucket.knownCount < bucket.closedCount && <span className="ml-2 text-xs text-muted">Partial</span>}</> : "—"}</td>;
                  })}
                </tr>)}</tbody>
              </table>
            </ScrollTable> : <Unavailable>No closed-position breakdown is available for these accounts.</Unavailable>}
            </div>
          </CollapsibleSection>
        </>
      )}
    </div>
  );
}


type ChartRow = { accountId: string; currency: string; at: string; cumulativeNet: string };

function ComparisonTable({ rows, accountLabel, zone, frame }: { rows: ChartRow[]; accountLabel: (id: string) => string; zone: string; frame: Frame }) {
  const dates = new Intl.DateTimeFormat(undefined, { timeZone: zone, dateStyle: "medium", ...(frame === "execution" ? { timeStyle: "short" } : {}) });
  const sorted = useTableSort(rows, { account: (row) => accountLabel(row.accountId), at: (row) => Date.parse(row.at), net: (row) => Number(row.cumulativeNet) }, null, ["account"]);
  return <table className={comparisonTable}>
    <caption className="sr-only">Cumulative realized P&amp;L by account · {zone}</caption>
    <thead className="bg-inset"><tr>
      <SortTh id="account" className="text-left" label="Account" sort={sorted.sort} onSort={sorted.onSort} />
      <SortTh id="at" className="text-left" label="Recorded through" sort={sorted.sort} onSort={sorted.onSort} />
      <SortTh id="net" className="text-left" label="Cumulative realized P&L" sort={sorted.sort} onSort={sorted.onSort} />
    </tr></thead>
    <tbody>{sorted.rows.map((row, index) => <tr key={`${row.accountId}-${row.at}-${index}`}>
      <th scope="row" className="text-left">{accountLabel(row.accountId)}</th><td>{dates.format(new Date(row.at))}</td><td className="text-left tabular-nums">{money(row.cumulativeNet, row.currency, true)}</td>
    </tr>)}</tbody>
  </table>;
}

/** The full-width table behind a chart's "View data table" link: /overview/cumulative, /overview/daily and /compare/cumulative. */
export function ChartDataPage(props: RouteProps) {
  const { account, accounts, search, revision, page, recordId } = props;
  const comparing = page === "compare";
  const selected = [...new Set(search.getAll("account").filter((id) => accounts.some((entry) => entry.accountId === id)))].slice(0, 4);
  const query = scopeQuery(search);
  for (const id of selected) query.append("account", id);
  const overview = useResource<OverviewReport>(comparing ? null : accountApi(account.accountId, "overview", scopeQuery(search)), revision);
  const compare = useResource<{ rows: Comparison[] }>(comparing && selected.length >= 2 ? `/api/compare?${query}` : null, revision);
  const frame = timeframes.find(({ value }) => value === search.get("timeframe"))?.value ?? "day";
  const back = accountUrl(account.accountId, comparing ? "compare" : "overview", search);
  const title = recordId === "daily" ? "Booked net P&L by trading day" : "Cumulative realized P&L";
  const data = overview.data;
  const loading = overview.loading || compare.loading;
  const error = overview.error ?? compare.error;
  let table: ReactNode = null;
  let caption = "";
  if (data) {
    const zone = data.scope.zone;
    caption = `${zone} · ${data.currency}`;
    if (recordId === "daily") {
      const days = groupPoints(data.series, "day", zone);
      const rows = days.map((point, index) => ({ at: point.at, net: Number(point.cumulativeNet) - (index ? Number(days[index - 1].cumulativeNet) : 0) }));
      table = rows.length ? <DailyTable rows={rows} dayLabel={new Intl.DateTimeFormat(undefined, { timeZone: zone, dateStyle: "medium" })} currency={data.currency} /> : null;
    } else {
      const points = groupPoints(data.series, frame, zone).filter((point) => Number.isFinite(Number(point.cumulativeNet)));
      const timestamp = new Intl.DateTimeFormat(undefined, { timeZone: zone, dateStyle: "medium", ...(frame === "execution" ? { timeStyle: "short" } : {}) });
      table = points.length ? <CumulativeTable points={points} frame={frame} currency={data.currency} zone={zone} timestamp={timestamp} /> : null;
    }
  } else if (compare.data?.rows.length) {
    const rows = compare.data.rows;
    const zone = rows[0].scope.zone;
    caption = zone;
    const flat: ChartRow[] = rows.flatMap((row) => groupPoints(row.series ?? [], frame, row.scope.zone)
      .filter(({ at, cumulativeNet }) => Number.isFinite(Date.parse(at)) && Number.isFinite(Number(cumulativeNet)))
      .map((point) => ({ accountId: row.accountId, currency: row.currency, at: point.at, cumulativeNet: point.cumulativeNet })));
    table = flat.length ? <ComparisonTable rows={flat} zone={zone} frame={frame} accountLabel={(id) => accounts.find((entry) => entry.accountId === id)?.label ?? "Account"} /> : null;
  }
  return <section className="grid min-w-0 gap-(--space-page-title)">
    <header className="grid gap-(--space-title-caption)">
      <a className="inline-flex w-fit items-center gap-2 text-xs font-semibold text-muted hover:text-foreground" href={back}><ArrowLeft size={14} aria-hidden="true" />{comparing ? "Compare accounts" : "Account overview"}</a>
      <h1 className="text-2xl font-bold tracking-tight sm:text-[32px]">{title}</h1>
      {caption && <p className="text-sm text-muted">{caption}</p>}
    </header>
    {loading && !data && !compare.data && <p role="status" className="text-sm text-muted">Loading chart data…</p>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {table ? <ScrollTable>{table}</ScrollTable> : !loading && !error && <Unavailable>No booked trading results to show for this range.</Unavailable>}
  </section>;
}
