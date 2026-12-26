import { ArrowLeft, ArrowUpRight, Minus, Plus, Star } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { accountApi, accountUrl, post, useResource } from "./api";
import { Button } from "./components/atoms/Button";
import { CollapsibleSection } from "./components/molecules/CollapsibleSection";
import { Dropdown } from "./components/atoms/Dropdown";
import { Input } from "./components/atoms/Input";
import { Field } from "./components/molecules/Field";
import { Metric } from "./components/molecules/Metric";
import { Meta } from "./components/molecules/Meta";
import { ScrollTable } from "./components/molecules/ScrollTable";
import { SortTh, useTableSort } from "./components/molecules/SortHeader";
import type { RouteProps } from "./shell";

type Mark = {
  at: string;
  bid: string | null;
  ask: string | null;
  bookedNet: string | null;
  unrealizedNet: string | null;
  estimatedNet: string | null;
  kind: string;
};

type Range = { from: string; to: string };

type QuotePath = {
  currency: string;
  symbol: string;
  coverage: string;
  reasonCode: string | null;
  gaps: Range[];
  points: Mark[];
  classification: string | null;
  observedPeak: string | null;
  peak: string | null;
  giveback: string | null;
  firstPositiveAt: string | null;
  timeInProfitSeconds: number | null;
  timeInLossSeconds: number | null;
  lifetimeSeconds: number | null;
  levels: {
    takeProfit: string | null;
    stopLoss: string | null;
    exitPrice: string | null;
    entryPrice: string | null;
    exitReason: "stopLoss" | "takeProfit" | "stopOut" | "other";
    closestToTakeProfit: { price: string; at: string; percentCovered: string | null } | null;
    closestToStopLoss: { price: string; at: string; percentCovered: string | null } | null;
  } | null;
  afterExit: {
    status: string;
    reasonCode: string | null;
    from: string | null;
    to: string | null;
    firstObservedEntryAt: string | null;
    firstObservedBreakEvenAt: string | null;
    entryStatus: string;
    breakEvenStatus: string;
    points?: { at: string; bid: string; ask: string; net: string }[];
  } | null;
};

type Order = {
  data: { symbol?: string; price_open?: string; sl?: string; tp?: string };
  related?: { kind: string; id: string }[];
  events?: { id: string; at: string | null; data: { price?: string; volume?: string; sl?: string; tp?: string } }[];
};

type Article = {
  title: string;
  url: string;
  source: string;
  occurredAt: string | null;
  publishedAt: string | null;
  matchedAt: string;
  matchedBy: "occurrence" | "publication";
};

type Job = {
  jobId: string;
  status: "queued" | "running" | "completed" | "partial" | "failed";
  reasonCode: string | null;
  request: { anchor: string; from: string; to: string; symbol: string; beforeMinutes: number; afterMinutes: number };
  result: { articles: Article[]; searchedThrough: string | null; coveredFrom: string | null; coveredTo: string | null } | null;
};

const timeframes = [
  { value: "0", label: "Every quote" },
  { value: "300", label: "5 minutes" },
  { value: "900", label: "15 minutes" },
  { value: "1800", label: "30 minutes" },
  { value: "3600", label: "1 hour" },
  { value: "14400", label: "4 hours" },
  { value: "86400", label: "1 day" },
];
const captureLabels: Record<string, string> = {
  available: "Covered",
  complete: "Covered",
  partial: "Partial",
  unavailable: "Unavailable",
  unconfigured: "Unavailable",
  noData: "Unavailable",
  pending: "Pending",
  stale: "Stale",
  estimated: "Estimated",
  notConnected: "Not connected",
  previouslyInProfit: "Previously in profit",
  neverObservedInProfit: "Never observed in profit",
  insufficientQuoteHistory: "Insufficient quote history",
  observed: "Observed",
  crossed: "Crossed",
  noCrossing: "No crossing within covered data",
  notObserved: "Not observed within covered data",
  notReached: "Not reached within covered data",
  unknown: "Unknown",
};
const reasons: Record<string, string> = {
  sourceNotConfigured: "No market-news catalog is configured for this workspace.",
  sourceUnavailable: "The market-news catalog could not be read.",
  coverageIncomplete: "The source covers only part of this window.",
  interrupted: "The request was interrupted. You can retry it.",
  noQuoteCoverage: "No verified executable quote history covers this position.",
  quoteCoveragePartial: "Recorded quotes do not cover enough of this position to estimate its full profit path.",
  quoteCoverageEstimated: "Estimates use the last recorded quote between updates. MT5 does not verify that every tick was returned.",
  windowTooLarge: "The broker returned too many records for the smallest import batch.",
  eligibleQuotesUnavailable: "No verified executable quotes are available for this position.",
  instrumentValuationUnavailable: "The instrument details needed to estimate marks have not been imported yet. Refresh data to import them.",
  instrumentModelUnsupported: "This instrument type cannot be valued from quotes yet.",
  currencyConversionUnavailable: "The instrument is priced in a different currency than the account, and currency conversion is not supported yet.",
  afterExitUnavailable: "The post-close scenario cannot be reconstructed from the recorded inputs.",
  afterExitQuotesUnavailable: "No verified quotes were available in this post-close window.",
  afterExitPositionUnavailable: "The position immediately before close cannot be reconstructed.",
  afterExitCoveragePartial: "Only part of the post-close window is covered.",
  nativeReadFailed: "The terminal could not return tick history for this window.",
  terminalUnavailable: "The terminal could not be reached.",
  terminalNotConfigured: "Connect a terminal to import price history.",
  workerTimeout: "The terminal took too long to answer.",
};
const label = (value: string | null | undefined) => value ? captureLabels[value] ?? value.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ") : "Unknown";
const reason = (value: string | null | undefined) => value ? reasons[value] ?? label(value) : null;
const display = (value: string | number | null | undefined) => value == null || value === "" ? "Unknown" : String(value);
const priceLevel = (value: string | undefined) => value == null ? "Unknown" : Number(value) === 0 ? "Unset" : display(value);
const signedMoney = (value: string | number | null, currency: string) => {
  if (value === null || !Number.isFinite(Number(value))) return "Unknown";
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(value)); }
  catch { return value + " " + currency; }
};
function stamp(value: string | null | undefined, zone: string) {
  const date = value ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return "Unknown";
  try { return new Intl.DateTimeFormat(undefined, { timeZone: zone, dateStyle: "medium", timeStyle: "medium" }).format(date); }
  catch { return date.toISOString(); }
}

type ChartValue = "bid" | "ask" | "estimatedNet";

function markSeries(points: Mark[], gaps: Range[], seconds: number, covered: boolean, key: ChartValue) {
  const groups: { t: number; net: number }[][] = [];
  let previous = -Infinity;
  for (const mark of points) {
    const t = Date.parse(mark.at);
    if (!Number.isFinite(t)) continue;
    const value = mark[key];
    if (value == null || !Number.isFinite(Number(value))) {
      previous = -Infinity;
      continue;
    }
    // Without full coverage each mark stands alone, but marks in one bucket still collapse to the last one.
    const last = groups.at(-1)?.at(-1);
    const sameBucket = !!seconds && !!last && mark.kind !== "realized" && Math.floor(last.t / (seconds * 1000)) === Math.floor(t / (seconds * 1000));
    const breaks = mark.kind === "realized" || previous === -Infinity || gaps.some((gap) => Date.parse(gap.from) <= t && Date.parse(gap.to) > previous);
    if (covered ? breaks : !sameBucket) groups.push([]);
    const group = groups.at(-1)!;
    const prior = group.at(-1);
    const point = { t, net: Number(value) };
    if (seconds && prior && Math.floor(prior.t / (seconds * 1000)) === Math.floor(t / (seconds * 1000))) group[group.length - 1] = point;
    else group.push(point);
    previous = t;
  }
  return groups;
}

// "71% of the way to take profit · 21 Dec 2026, 20:57:26": how far along the entry-to-level distance the closest price got.
function coverCaption(closest: { at: string; percentCovered: string | null }, level: string, zone: string) {
  return (closest.percentCovered == null ? "" : closest.percentCovered.replace(/\.0$/, "") + "% of the way to " + level + " · ") + stamp(closest.at, zone);
}

function priceLevels(data: QuotePath): ChartLevel[] {
  const found = data.levels;
  if (!found) return [];
  return ([
    [found.takeProfit, "Take profit", "text-[var(--analytics-success)]"],
    [found.stopLoss, "Stop loss", "text-danger"],
    [found.entryPrice, "Entry", "text-accent"],
    [found.exitPrice, "Closed", "text-muted"],
  ] as const).flatMap(([value, label, className]) => value != null && Number.isFinite(Number(value)) ? [{ value: Number(value), label, className }] : []);
}

type ChartLevel = { value: number; label: string; className: string };
type ChartMark = { at: string; value: number; label: string; className: string };

function priceMarks(data: QuotePath): ChartMark[] {
  const found = data.levels;
  if (!found) return [];
  return ([
    [found.closestToTakeProfit, "Closest to take profit", "text-[var(--analytics-success)]"],
    [found.closestToStopLoss, "Closest to stop loss", "text-danger"],
  ] as const).flatMap(([closest, label, className]) => closest ? [{ at: closest.at, value: Number(closest.price), label, className }] : []);
}

function MarkChart({ path, seconds, zone, quotes = false, levels = [], marks = [] }: { path: QuotePath; seconds: number; zone: string; quotes?: boolean; levels?: ChartLevel[]; marks?: ChartMark[] }) {
  const clip = useId();
  const [hover, setHover] = useState<number | null>(null);
  const points = [...path.points].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const covered = path.coverage === "complete";
  const keys: ChartValue[] = quotes ? ["bid", "ask"] : ["estimatedNet"];
  const everyPoint = keys.map((key) => markSeries(points, path.gaps, 0, covered, key).flat());
  const all = everyPoint.flat();
  if (!all.length) return <p className="grid min-h-44 place-items-center rounded-xl bg-inset px-6 text-center text-sm text-muted">{quotes ? "No price history for this window. Recorded fills and events are still available." : "No supported position marks for this interval."}</p>;
  const start = Math.min(...all.map((point) => point.t));
  const end = Math.max(...all.map((point) => point.t));
  const low = Math.min(...all.map((point) => point.net), ...levels.map((level) => level.value), ...(quotes ? [] : [0]));
  const high = Math.max(...all.map((point) => point.net), ...levels.map((level) => level.value), ...(quotes ? [] : [0]));
  const x = (t: number) => 12 + (t - start) / Math.max(1, end - start) * 576;
  const y = (value: number) => high === low ? 89 : 12 + (high - value) / (high - low) * 154;
  const ranges = keys.map((key) => markSeries(points, path.gaps, seconds, covered, key));
  const formatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 });
  const nearest = (series: { t: number; net: number }[], t: number) => series.reduce((best, point) => Math.abs(point.t - t) < Math.abs(best.t - t) ? point : best);
  const at = hover == null ? null : everyPoint.map((series) => nearest(series, hover));
  const loss = (net: number) => !quotes && net < 0 ? "text-danger" : undefined;
  const move = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const t = start + ((event.clientX - box.left) / box.width * 600 - 12) / 576 * (end - start);
    setHover(nearest(everyPoint[0], t).t);
  };
  const share = at ? x(at[0].t) / 600 : 0;
  return (
    <figure>
      {quotes && <div className="mb-2 grid gap-2 text-xs text-muted">
        <div className="flex gap-4"><span className="text-accent">Bid</span><span>Ask</span></div>
        {levels.length > 0 && <div className="flex flex-wrap gap-x-4 gap-y-1">
          {levels.map((level) => <span key={level.label} className={"inline-flex items-center gap-1.5 " + level.className}>
            <svg width="14" height="2" aria-hidden="true"><line x1="0" x2="14" y1="1" y2="1" stroke="currentColor" strokeWidth="2" strokeDasharray="3 2" /></svg>
            {level.label} {formatter.format(level.value)}
          </span>)}
        </div>}
      </div>}
      <div className="relative">
      <svg viewBox="0 0 600 180" preserveAspectRatio="none" className="h-44 w-full text-accent sm:h-52" role="img"
        aria-label={quotes ? "Recorded bid and ask quotes" : "Observed position net P&L"} onMouseMove={move} onMouseLeave={() => setHover(null)}>
        {!quotes && <defs>
          <clipPath id={clip + "gain"}><rect x="0" y="0" width="600" height={Math.max(0, y(0))} /></clipPath>
          <clipPath id={clip + "loss"}><rect x="0" y={y(0)} width="600" height={Math.max(0, 180 - y(0))} /></clipPath>
        </defs>}
        {[12, 50.5, 89, 127.5, 166].map((line) => <line key={line} x1="12" x2="588" y1={line} y2={line} stroke="var(--analytics-divider)" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />)}
        {!quotes && <line x1="12" x2="588" y1={y(0)} y2={y(0)} stroke="currentColor" strokeDasharray="3 6" opacity="0.4" vectorEffect="non-scaling-stroke" />}
        {levels.map((level) => <line key={level.label} className={level.className} x1="12" x2="588" y1={y(level.value)} y2={y(level.value)} stroke="currentColor" strokeWidth="1.5" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />)}
        {ranges.map((series, seriesIndex) => series.map((range, index) => {
          const color = seriesIndex === 0 ? "currentColor" : "var(--analytics-muted)";
          if (range.length === 1) return <circle key={seriesIndex + ":" + index} className={loss(range[0].net)} cx={x(range[0].t)} cy={y(range[0].net)} r="2" fill={color} />;
          const line = range.map((p) => x(p.t) + "," + y(p.net)).join(" ");
          if (quotes) return <polyline key={seriesIndex + ":" + index} points={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />;
          return <g key={seriesIndex + ":" + index} fill="none" strokeWidth="2">
            <polyline points={line} stroke="currentColor" clipPath={`url(#${clip}gain)`} vectorEffect="non-scaling-stroke" />
            <polyline points={line} stroke="currentColor" className="text-danger" clipPath={`url(#${clip}loss)`} vectorEffect="non-scaling-stroke" />
          </g>;
        }))}
        {at && <>
          <line x1={x(at[0].t)} x2={x(at[0].t)} y1="12" y2="166" stroke="var(--analytics-muted)" strokeDasharray="2 3" opacity="0.6" vectorEffect="non-scaling-stroke" />
          {at.map((point, index) => <circle key={index} className={loss(point.net)} cx={x(point.t)} cy={y(point.net)} r="3.5" fill={index === 0 ? "currentColor" : "var(--analytics-muted)"} />)}
        </>}
      </svg>
      {marks.map((mark) => {
        const t = Date.parse(mark.at);
        if (!Number.isFinite(t)) return null;
        return <Star key={mark.label} size={14} fill="currentColor" aria-label={mark.label} role="img" className={"pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 " + mark.className}
          style={{ left: x(t) / 600 * 100 + "%", top: y(mark.value) / 180 * 100 + "%" }} />;
      })}
      {at && <div role="status" className="ha-chart-readout pointer-events-none absolute top-0 z-10 grid gap-0.5 rounded-lg border border-divider px-3 py-2 text-xs shadow-lg"
        style={{ left: share * 100 + "%", transform: `translateX(${share > 0.7 ? "-100%" : share < 0.3 ? "0" : "-50%"})` }}>
        <span className="text-muted">{stamp(new Date(at[0].t).toISOString(), zone)}</span>
        {quotes
          ? <span className="font-semibold tabular-nums">Bid {formatter.format(at[0].net)}{at[1] && <> · Ask {formatter.format(at[1].net)}</>}</span>
          : <span className={"font-semibold tabular-nums " + (loss(at[0].net) ?? "")}>{signedMoney(at[0].net, path.currency)}</span>}
      </div>}
      </div>
      {/* The clip on the outer box hides a divider that lands at the start of a wrapped line, so only dividers between neighbours show. */}
      <div className="mt-2 overflow-hidden"><figcaption className="-ml-3 flex flex-wrap gap-y-1 text-xs text-muted [&>span]:mr-3 [&>span]:border-l [&>span]:border-divider [&>span]:pl-3">
        <span>{quotes ? formatter.format(low) : signedMoney(low, path.currency)} to {quotes ? formatter.format(high) : signedMoney(high, path.currency)} · Observed values only</span>
        <span>{stamp(new Date(start).toISOString(), zone)}{end > start && <> to {stamp(new Date(end).toISOString(), zone)}</>}</span>
      </figcaption></div>
    </figure>
  );
}

const hours = (seconds: number | null) => seconds == null ? "Unknown" : (seconds / 3600).toFixed(1) + " h";
const share = (part: number | null, whole: number | null) => part == null || !whole ? undefined : Math.round(part / whole * 100) + "% of lifetime";

// Answers the window question from what was recorded: a crossing is a yes, none seen is a no.
function crossing(at: string | null, window: NonNullable<QuotePath["afterExit"]>, zone: string) {
  if (at) return { value: "Yes", tone: "positive" as const, caption: stamp(at, zone) };
  if (!window.points?.length) return { value: "No quotes", caption: "none recorded in the window" };
  return { value: "No", caption: window.status === "complete" ? undefined : "within the recorded quotes" };
}

function Metrics({ data, zone }: { data: QuotePath; zone: string }) {
  const showPeak = data.observedPeak != null;
  return <dl className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
    <Metric label="Ever in profit?" value={data.firstPositiveAt ? "Yes" : data.coverage === "complete" ? "No" : "Unknown"}
      help={data.firstPositiveAt ? "First in profit at " + stamp(data.firstPositiveAt, zone) + "." : undefined} tone={data.firstPositiveAt ? "positive" : "neutral"} />
    <Metric label={data.coverage === "estimated" ? "Estimated time in profit" : "Time in profit"} value={hours(data.timeInProfitSeconds)} caption={share(data.timeInProfitSeconds, data.lifetimeSeconds)} />
    <Metric label={data.coverage === "estimated" ? "Estimated time in loss" : "Time in loss"} value={hours(data.timeInLossSeconds)} caption={share(data.timeInLossSeconds, data.lifetimeSeconds)} />
    <Metric label={data.coverage === "estimated" ? "Estimated giveback at exit" : "Giveback at exit"} value={signedMoney(data.giveback, data.currency)}
      help="How much net P&L was given back between the peak and the final realized P&L at exit." />
    {showPeak && <Metric label={data.peak == null ? "Observed peak" : "Peak net P&L"} value={signedMoney(data.peak ?? data.observedPeak, data.currency)} />}
  </dl>;
}

function PositionReview({ props, id }: { props: RouteProps; id: string }) {
  const [minutes, setMinutes] = useState(60);
  const [applied, setApplied] = useState(60);
  const [timeframe, setTimeframe] = useState(0);
  const [compare, setCompare] = useState(false);
  const [comparison, setComparison] = useState(300);
  // The review window re-runs as the minutes change, after a short pause for typing.
  useEffect(() => {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return;
    const timer = setTimeout(() => setApplied(minutes), 400);
    return () => clearTimeout(timer);
  }, [minutes]);
  const applyMinutes = (value: number) => {
    const next = Math.min(1440, Math.max(1, Math.round(value) || 60));
    setMinutes(next);
    setApplied(next);
  };
  // A longer post-close window needs the quotes after the close, which are only fetched up to an hour by default.
  const importedWindow = useRef(60);
  useEffect(() => {
    if (applied <= importedWindow.current || props.fixture || !props.account.terminalPath) return;
    importedWindow.current = applied;
    void importQuotes(false, applied);
  }, [applied]);
  const search = new URLSearchParams({ afterMinutes: String(applied) });
  const [quoteReload, setQuoteReload] = useState(0);
  const [pull, setPull] = useState<{ state: "idle" | "running" | "done" | "failed"; reason?: string }>({ state: "idle" });
  const tried = useRef("");
  const quote = useResource<QuotePath>(accountApi(props.account.accountId, "positions/" + encodeURIComponent(id) + "/quotes", search), props.revision + quoteReload);
  const hasQuotes = !!quote.data?.points.some((point) => point.bid != null || point.ask != null);

  async function importQuotes(force = false, afterMinutes = 0) {
    setPull({ state: "running" });
    try {
      const result = await post<{ windowRead: boolean; state: { reasonCode: string | null } }>(
        accountApi(props.account.accountId, "positions/" + encodeURIComponent(id) + "/quotes/import"), { force, afterMinutes });
      setQuoteReload((count) => count + 1);
      setPull(result.windowRead ? { state: "done" } : { state: "failed", reason: result.state.reasonCode ?? undefined });
    } catch (failure) {
      setPull({ state: "failed", reason: failure instanceof Error ? failure.message : "sourceUnavailable" });
    }
  }

  // One automatic attempt per position and page visit; a failed attempt waits for the button.
  useEffect(() => {
    if (!quote.data?.symbol || props.fixture || !props.account.terminalPath || tried.current === id) return;
    tried.current = id;
    void importQuotes();
  }, [quote.data, id]);
  const zone = props.search.get("tz") || props.account.reportingZone;
  const data = quote.data;
  return <>
  <CollapsibleSection scope="position" id="lifetime" title="Position lifetime" description={<>{data ? <>{data.symbol} · </> : null}{zone}</>}>
  <div className="grid gap-4 sm:gap-6">
    {quote.loading && <p role="status" className="text-sm text-muted">Loading quote evidence…</p>}
    {quote.error && <p role="status" className="text-sm text-muted">Quote evidence unavailable. {quote.error}</p>}
    {data && <>
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold">Price</h3>
          {data.points.some((point) => point.bid != null || point.ask != null) && <div className="flex flex-wrap items-center gap-3">
            <Dropdown label="Group quotes by" options={timeframes} value={String(timeframe)} onValueChange={(value) => setTimeframe(Number(value))} />
            <Button aria-pressed={compare} onClick={() => setCompare(!compare)}>Compare groupings</Button>
            {compare && <Dropdown label="Comparison grouping" options={timeframes} value={String(comparison)} onValueChange={(value) => setComparison(Number(value))} />}
          </div>}
        </div>
        {pull.state === "running" && <p role="status" className="text-sm text-muted">Importing price history…</p>}
        {pull.state === "failed" && <p role="status" className="flex flex-wrap items-center gap-3 text-sm text-muted">{(pull.reason && reasons[pull.reason]) || "Price history could not be imported for the whole position."}<Button variant="quiet" onClick={() => void importQuotes()}>Retry missing price history</Button></p>}
        {pull.state === "done" && !hasQuotes && !quote.loading && <p role="status" className="flex flex-wrap items-center gap-3 text-sm text-muted">The broker returned no usable quotes for this position.<Button variant="quiet" onClick={() => void importQuotes(true)}>Recheck broker history</Button></p>}
        <div className={"grid gap-6 " + (compare ? "lg:grid-cols-2" : "")}>
          <MarkChart path={data} seconds={timeframe} zone={zone} quotes levels={priceLevels(data)} marks={priceMarks(data)} />
          {compare && <MarkChart path={data} seconds={comparison} zone={zone} quotes levels={priceLevels(data)} marks={priceMarks(data)} />}
        </div>
        {data.levels && (data.levels.closestToTakeProfit || data.levels.closestToStopLoss) && <dl className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
          {data.levels.closestToTakeProfit && <Metric label="Closest to take profit" help="The executable price that came closest to the take profit while the position was open, and how much of the distance from entry to take profit it covered. Marked with a star on the chart." value={data.levels.closestToTakeProfit.price} caption={coverCaption(data.levels.closestToTakeProfit, "take profit", zone)} />}
          {data.levels.closestToStopLoss && <Metric label="Closest to stop loss" help="The executable price that came closest to the stop loss while the position was open. Shown when the position was not closed by its stop. The percentage is how much of the distance from entry to stop loss it covered. Marked with a star on the chart." value={data.levels.closestToStopLoss.price} caption={coverCaption(data.levels.closestToStopLoss, "stop loss", zone)} />}
        </dl>}
        {compare && <p className="text-xs text-muted">Both charts use the same time and price ranges. When coverage is complete, each group shows its last quote. Partial coverage shows individual observations.</p>}
      </div>
      <div className="grid gap-3 border-t border-divider pt-6">
        <h3 className="font-semibold">Net P&amp;L <span className="text-xs text-muted">· {data.currency}</span></h3>
        <MarkChart path={data} seconds={timeframe} zone={zone} />
      </div>
      {data.points.length > 0 && <a className="ha-link ml-auto w-fit" target="_blank" rel="noopener"
        href={accountUrl(props.account.accountId, "positions", props.search, id, "chart-data")}>View chart data<ArrowUpRight size={15} className="shrink-0" aria-hidden="true" /></a>}
    </>}
  </div>
  </CollapsibleSection>
  {data && <>
    <CollapsibleSection scope="position" id="profit-path" title="Profit path"
      description={<>{label(data.coverage)} quote coverage{data.reasonCode && <> · {reason(data.reasonCode)}</>}</>}>
    <div className="grid gap-4 sm:gap-6">
      <Metrics data={data} zone={zone} />
      {data.gaps.length > 0 && <details className="group/rv">
        <summary className="ha-link list-none [&::-webkit-details-marker]:hidden">Show quote gaps ({data.gaps.length})<Plus size={15} className="shrink-0 group-open/rv:hidden" aria-hidden="true" /><Minus size={15} className="hidden shrink-0 group-open/rv:block" aria-hidden="true" /></summary>
        <ul className="mt-2 grid gap-1 text-sm text-muted">{data.gaps.map((gap, index) => <li key={gap.from + ":" + index}>{stamp(gap.from, zone)} to {stamp(gap.to, zone)}</li>)}</ul>
      </details>}
    </div>
    </CollapsibleSection>
      {data.afterExit?.from && <CollapsibleSection scope="position" id="after-close" title="After close"
        description="Hypothetical review based on observed quotes after the actual exit. Missing quotes can conceal an earlier crossing.">
      <div className="grid gap-4 sm:gap-6">
        <Field label="Minutes after close" info="Updates as you type.">
          <Input className="w-28" type="number" min={1} max={1440} required value={minutes || ""} placeholder="Minutes"
            onChange={(event) => setMinutes(Number(event.target.value))}
            onBlur={() => applyMinutes(minutes)}
            onKeyDown={(event) => { if (event.key === "Enter") applyMinutes(minutes); }} />
        </Field>
        {(minutes > 1440 || minutes < 1 || minutes !== applied || quote.loading) && <p className="-mt-2 text-xs text-muted" role="status">{minutes > 1440 || minutes < 1 ? "Enter 1 to 1,440 minutes." : "Updating…"}</p>}
        <Meta className="text-sm text-muted" items={[<>{stamp(data.afterExit.from, zone)} to {stamp(data.afterExit.to, zone)}</>, label(data.afterExit.status), data.afterExit.reasonCode ? reason(data.afterExit.reasonCode) : null]} />
        {!!data.afterExit.points?.length && <MarkChart zone={zone} seconds={0} path={{ ...data, coverage: data.afterExit.status === "complete" ? "complete" : "partial",
          points: data.afterExit.points.map((point) => ({ at: point.at, bid: point.bid, ask: point.ask, bookedNet: null, unrealizedNet: null, estimatedNet: point.net, kind: "quote" })) }} />}
        <dl className="grid gap-3 sm:grid-cols-2">
          <Metric label="Returned to entry" help="Whether the price came back to the entry price within the window, judged from the recorded quotes." {...crossing(data.afterExit.firstObservedEntryAt, data.afterExit, zone)} />
          <Metric label="Broke even" help="Whether the position would have reached a net profit of zero or better (after costs) within the window, judged from the recorded quotes." {...crossing(data.afterExit.firstObservedBreakEvenAt, data.afterExit, zone)} />
        </dl>
      </div>
      </CollapsibleSection>}
  </>}
  </>;
}

function OrderEvidence({ props, id }: { props: RouteProps; id: string }) {
  const order = useResource<Order>(accountApi(props.account.accountId, "orders/" + encodeURIComponent(id)), props.revision);
  const zone = props.search.get("tz") || props.account.reportingZone;
  const data = order.data;
  const relatedPosition = data?.related?.find((link) => link.kind === "positions");
  const linkedDeal = data?.related?.find((link) => link.kind === "deals");
  const deal = useResource<Pick<Order, "related">>(
    linkedDeal && !relatedPosition ? accountApi(props.account.accountId, "deals/" + encodeURIComponent(linkedDeal.id)) : null,
    props.revision,
  );
  const position = relatedPosition ?? deal.data?.related?.find((link) => link.kind === "positions");
  const num = (value: string | undefined) => value == null || !Number.isFinite(Number(value)) ? null : Number(value);
  const fills = useTableSort(data?.events ?? [], {
    time: (fill) => fill.at ? Date.parse(fill.at) : null, lots: (fill) => num(fill.data.volume), price: (fill) => num(fill.data.price),
    sl: (fill) => num(fill.data.sl), tp: (fill) => num(fill.data.tp),
  });
  if (!data) return null;
  return <CollapsibleSection scope="order" id="lifetime" title="Order lifetime">
    <div className="grid gap-4 sm:gap-6">
    <p className="grid min-h-44 place-items-center rounded-xl bg-inset px-6 text-center text-sm text-muted">No price history for this window. Recorded order evidence is still available.</p>
    <dl className="grid gap-3 sm:grid-cols-3">
      {[["Requested price", display(data.data.price_open)], ["Recorded SL", priceLevel(data.data.sl)], ["Recorded TP", priceLevel(data.data.tp)]].map(([name, value]) =>
        <div key={name} className="border-b border-divider pb-2 last:border-b-0"><dt className="text-xs text-muted">{name}</dt><dd className="mt-1 text-sm font-semibold">{value}</dd></div>)}
    </dl>
    {!!data.events?.length && <details className="group/rv">
      <summary className="ha-link list-none [&::-webkit-details-marker]:hidden">Show fills and recorded levels<Plus size={15} className="shrink-0 group-open/rv:hidden" aria-hidden="true" /><Minus size={15} className="hidden shrink-0 group-open/rv:block" aria-hidden="true" /></summary>
      <div className="mt-3">
        <ScrollTable>
          <table className="w-full text-left text-sm [&_td]:border-b [&_td]:border-divider [&_td]:p-2 [&_th]:p-2 [&_tbody_tr:last-child_td]:border-b-0">
            <caption className="sr-only">Recorded order fills and levels at each fill</caption>
            <thead><tr>{[["time", "Time"], ["lots", "Lots"], ["price", "Price"], ["sl", "SL"], ["tp", "TP"]].map(([key, name]) => <SortTh key={key} id={key} label={name} sort={fills.sort} onSort={fills.onSort} />)}</tr></thead>
            <tbody>{fills.rows.map((fill) => <tr key={fill.id}>
              <td className="whitespace-nowrap">{stamp(fill.at, zone)}</td><td>{display(fill.data.volume)}</td><td>{display(fill.data.price)}</td>
              <td>{priceLevel(fill.data.sl)}</td><td>{priceLevel(fill.data.tp)}</td>
            </tr>)}</tbody>
          </table>
        </ScrollTable>
      </div>
    </details>}
    {position && <a className="ha-link" href={accountUrl(props.account.accountId, "positions", props.search, position.id)}>Review the linked position quote path</a>}
    </div>
  </CollapsibleSection>;
}

function safeLink(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function stored<T,>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") as T ?? fallback; }
  catch { return fallback; }
}

function remember(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* The active request remains visible if browser persistence is unavailable. */ }
}

function NewsReview({ props, kind, id }: { props: RouteProps; kind: "positions" | "orders"; id: string }) {
  const key = ["hercules-news", props.account.accountId, kind, id].join(":");
  const defaultWindow = stored(key + ":window", { before: 30, after: 30 });
  const [before, setBefore] = useState(defaultWindow.before);
  const [after, setAfter] = useState(defaultWindow.after);
  const [jobId, setJobId] = useState(() => stored<string | null>(key + ":job", null));
  const [posted, setPosted] = useState<Job>();
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = accountApi(props.account.accountId, "news");
  const status = useResource<Job>(jobId ? path + "/" + encodeURIComponent(jobId) : null, version);
  const job = status.data ?? posted;
  const zone = props.search.get("tz") || props.account.reportingZone;

  useEffect(() => {
    if (job?.status !== "running" && job?.status !== "queued") return;
    const timer = window.setTimeout(() => setVersion((value) => value + 1), 1500);
    return () => window.clearTimeout(timer);
  }, [job, version]);

  async function request(event?: FormEvent, retry = false) {
    event?.preventDefault();
    setBusy(true);
    setError("");
    try {
      const next = await post<Job>(
        retry && jobId ? path + "/" + encodeURIComponent(jobId) + "/retry" : path,
        retry ? {} : { kind, recordId: id, beforeMinutes: before, afterMinutes: after },
      );
      remember(key + ":window", { before: next.request.beforeMinutes, after: next.request.afterMinutes });
      remember(key + ":job", next.jobId);
      setPosted(next);
      setJobId(next.jobId);
      setVersion((value) => value + 1);
    } catch (error) {
      setError(error instanceof Error ? error.message : "The news request could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  return <CollapsibleSection scope={kind === "positions" ? "position" : "order"} id="news" title={kind === "positions" ? "Market news near close" : "Market news"}
    description="Search the configured source around the recorded close or final event. Occurrence and publication times are reported separately.">
    <div className="grid gap-4 sm:gap-6">
    <form onSubmit={(event) => void request(event)} className="flex flex-wrap items-end gap-3">
      <Field label="Minutes before"><Input className="w-28" type="number" min={0} max={1440} required value={Number.isFinite(before) ? before : ""} placeholder="Minutes" onChange={(event) => setBefore(event.target.valueAsNumber)} /></Field>
      <Field label="Minutes after"><Input className="w-28" type="number" min={0} max={1440} required value={Number.isFinite(after) ? after : ""} placeholder="Minutes" onChange={(event) => setAfter(event.target.valueAsNumber)} /></Field>
      <Button type="submit" disabled={busy || !Number.isFinite(before + after) || before + after < 1}>{busy ? "Checking…" : "Check news"}</Button>
      {job && (job.status === "failed" || job.status === "partial") && <Button disabled={busy} onClick={() => void request(undefined, true)}>Retry saved request</Button>}
    </form>
    {(error || status.error) && <p className="text-sm text-danger" role="status">{error || status.error}</p>}
    {job && <div className="grid gap-3 border-t border-divider pt-4" role="region" aria-label="Saved news request">
      <p className="text-sm" role="status">{label(job.status)} · {job.request.symbol}{job.reasonCode ? " · " + reason(job.reasonCode) : ""}</p>
      <p className="text-sm text-muted">Anchor {stamp(job.request.anchor, zone)} · {stamp(job.request.from, zone)} to {stamp(job.request.to, zone)}</p>
      {job.result?.searchedThrough && <p className="text-sm text-muted">Searched through {stamp(job.result.searchedThrough, zone)}</p>}
      {job.result?.articles.length ? <ol className="grid gap-3">{job.result.articles.map((article, index) => {
        const url = safeLink(article.url);
        return <li key={article.url + ":" + index} className="border-b border-divider pb-3">
          {url ? <a href={url} className="ha-link" target="_blank" rel="noreferrer noopener">{article.title}</a> : <p>{article.title}</p>}
          <p className="mt-1 text-xs text-muted">{article.source} · Matched by {article.matchedBy}</p>
          <p className="mt-1 text-sm text-muted">Occurred {stamp(article.occurredAt, zone)} · Published {stamp(article.publishedAt, zone)}</p>
        </li>;
      })}</ol> : job.result && <p className="text-sm text-muted">{job.status === "completed" ? "No matching articles in the searched window." : "No matching articles in the available coverage."}</p>}
    </div>}
    </div>
  </CollapsibleSection>;
}

export function ReviewActions(props: RouteProps) {
  const { account, page, recordId } = props;
  if (!recordId || (page !== "positions" && page !== "orders")) return null;
  const scope = account.accountId + ":" + page + ":" + recordId;
  return page === "positions" ? <PositionReview key={scope} props={props} id={recordId} /> : <OrderEvidence key={scope} props={props} id={recordId} />;
}

export function TradeNews(props: RouteProps) {
  const { account, page, recordId } = props;
  if (!recordId || (page !== "positions" && page !== "orders")) return null;
  return <NewsReview key={account.accountId + ":" + page + ":" + recordId} props={props} kind={page} id={recordId} />;
}

// Full-width table behind "View chart data", opened in its own tab as a sub-page of the position.
export function PositionChartData(props: RouteProps) {
  const { account, recordId: id } = props;
  const quote = useResource<QuotePath>(accountApi(account.accountId, "positions/" + encodeURIComponent(id ?? "") + "/quotes", new URLSearchParams({ afterMinutes: "60" })), props.revision);
  const zone = props.search.get("tz") || account.reportingZone;
  const data = quote.data;
  const num = (value: string | null) => value == null || !Number.isFinite(Number(value)) ? null : Number(value);
  const points = useTableSort(data?.points ?? [], {
    time: (row) => Date.parse(row.at), evidence: (row) => row.kind, bid: (row) => num(row.bid), ask: (row) => num(row.ask),
    booked: (row) => num(row.bookedNet), mark: (row) => num(row.unrealizedNet), net: (row) => num(row.estimatedNet),
  }, null, ["evidence"]);
  return <section className="grid min-w-0 gap-(--space-item)">
    <header className="grid gap-(--space-title-caption)">
      <a className="inline-flex w-fit items-center gap-2 text-xs font-semibold text-muted hover:text-foreground" href={accountUrl(account.accountId, "positions", props.search, id ?? undefined)}>
        <ArrowLeft size={14} aria-hidden="true" />Position #{id}
      </a>
      <h1 className="text-2xl font-bold tracking-tight sm:text-[32px]">Chart data</h1>
      {data && <p className="text-sm text-muted">{data.symbol} · {zone} · {data.currency}</p>}
    </header>
    {quote.loading && !data && <p role="status" className="text-sm text-muted">Loading quote evidence…</p>}
    {quote.error && <p role="status" className="text-sm text-muted">Quote evidence unavailable. {quote.error}</p>}
    {data && (data.points.length ? <ScrollTable>
      <table className="w-full text-left text-sm [&_td]:border-t [&_td]:border-divider [&_td]:p-2 [&_th]:p-2">
        <caption className="sr-only">Observed executable quotes and estimated position values</caption>
        <thead><tr>{[["time", "Time"], ["evidence", "Evidence"], ["bid", "Bid"], ["ask", "Ask"], ["booked", "Booked net"], ["mark", "Remaining mark"], ["net", "Net value"]].map(([key, name]) => <SortTh key={key} id={key} label={name} sort={points.sort} onSort={points.onSort} />)}</tr></thead>
        <tbody>{points.rows.map((row, index) => <tr key={row.at + ":" + index}>
          <td className="whitespace-nowrap">{stamp(row.at, zone)}</td><td>{row.kind === "realized" ? "Realized close" : label(row.kind)}</td><td>{display(row.bid)}</td><td>{display(row.ask)}</td>
          <td>{signedMoney(row.bookedNet, data.currency)}</td><td>{signedMoney(row.unrealizedNet, data.currency)}</td>
          <td>{signedMoney(row.estimatedNet, data.currency)}</td>
        </tr>)}</tbody>
      </table>
    </ScrollTable> : <p className="text-sm text-muted">No quote data is recorded for this position.</p>)}
  </section>;
}
