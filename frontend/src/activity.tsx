import { ScrollTable } from "./components/molecules/ScrollTable";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronLeft, ChevronRight, Search, SlidersHorizontal, X } from "lucide-react";
import { accountApi, accountUrl, get, useResource, type SourceState } from "./api";
import { CollapsibleSection } from "./components/molecules/CollapsibleSection";
import { Button } from "./components/atoms/Button";
import { Dropdown } from "./components/atoms/Dropdown";
import { Input } from "./components/atoms/Input";
import { Field, FieldGroup } from "./components/molecules/Field";
import { Modal } from "./components/molecules/Modal";
import { Metric } from "./components/molecules/Metric";
import { SegmentedControl } from "./components/molecules/SegmentedControl";
import { Meta } from "./components/molecules/Meta";
import { SortTh, useTableSort, type SortState } from "./components/molecules/SortHeader";
import { addPicked, clearPicked, embedded, maxCompare, pickedKey, removeManyPicked, removePicked, togglePicked, usePicked, type Picked } from "./sideBySide";
import type { RouteProps } from "./shell";

type BrokerFields = Record<string, string | number | boolean | null | undefined>;
type Related = { kind: "orders" | "positions" | "deals"; id: string };
type TradeEvent = {
  dealId: string;
  at: string | null;
  entryKind: string;
  signedLots?: string | null;
  bookedNet?: string | null;
  orderTicket?: string | null;
  raw?: BrokerFields;
};
type Position = {
  positionId: string;
  positionTicket?: string | null;
  symbol: string | null;
  openedAt?: string | null;
  closedAt?: string | null;
  durationSeconds?: number | null;
  asOf?: string | null;
  side?: string | null;
  state?: string;
  signedLots?: string | null;
  netRealized?: string | null;
  slPercent?: string | null;
  tpPercent?: string | null;
  floatingPnl?: string | null;
  coverage?: SourceState["status"];
  sessionLabel?: string;
  events?: TradeEvent[];
  raw?: BrokerFields | null;
  related?: Related[];
};
type BrokerRow = {
  id: string;
  data: BrokerFields;
  at: string | null;
  related?: Related[];
  events?: BrokerRow[];
};
type Period = { period: string; net: string; deals: number };
type ActivityRow = Position | BrokerRow | Period;
type ActivityResponse = {
  rows: ActivityRow[];
  count: number;
  nextOffset: number | null;
  state: SourceState;
  scope: { from: string; to: string; timezone: string; tab: string };
};

const sections = [
  ["closed", "Closed positions"], ["open", "Open positions"], ["orders", "Orders"],
  ["pending", "Pending orders"], ["deals", "Deals"], ["daily", "Daily"], ["monthly", "Monthly"],
] as const;
type Tab = typeof sections[number][0];
const filterNames = {
  q: "Search", symbol: "Symbol", side: "Side", result: "Result", status: "Status",
  day: "Day", hour: "Entry hour", session: "Session", run: "Run", cohort: "Profit path",
} as const;
const states: Record<SourceState["status"], string> = {
  pending: "Awaiting MT5 history",
  available: "Source available",
  partial: "Partial history. Some records may be missing.",
  stale: "Showing the last available snapshot",
  unavailable: "History is unavailable",
  notConnected: "The source is disconnected",
};
const orderStates = ["Started", "Placed", "Canceled", "Partially filled", "Filled", "Rejected", "Expired"];
const orderStateFilters = ["started", "placed", "canceled", "partial", "filled", "rejected", "expired"];
const entryNames: Record<string, string> = {
  in: "Open or add", out: "Exit", inOut: "Reverse", outBy: "Close by", adjustment: "Adjustment", unknown: "Entry unavailable",
};
export const tableClass = "min-w-full border-collapse text-left text-xs [&_td]:h-12 [&_td]:border-b [&_td]:border-divider [&_td]:px-3 [&_th]:h-10 [&_th]:bg-inset [&_th]:px-3 [&_th]:font-semibold [&_th]:text-muted [&_th:first-child]:rounded-l-lg [&_th:last-child]:rounded-r-lg";
const cohortNames: Record<string, string> = {
  previouslyInProfit: "Loss after profit",
  neverObservedInProfit: "Never observed in profit",
  insufficientQuoteHistory: "Insufficient quote history",
};
export const headingClass = "text-[26px]/[1.2] font-bold tracking-tight sm:text-[32px]";

function pnlTone(amount: BrokerFields[string]) {
  if (Number(amount) > 0) return "text-[var(--analytics-success)]";
  if (Number(amount) < 0) return "text-danger";
  return "";
}

export function amountCell(amount: BrokerFields[string], currency: string) {
  return <span className={"font-semibold " + pnlTone(amount)}>{formatted(amount, currency)}</span>;
}

function duration(seconds?: number | null) {
  if (seconds == null) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return hours ? hours + " h " + minutes + " min" : minutes ? minutes + " min" : seconds + " s";
}

function tableStamp(value: string | null | undefined, timeZone: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return "—";
  const date = new Date(value);
  const format = (zone: string) => {
    const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: zone }).format(date);
    const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone }).format(date);
    return day + " · " + time;
  };
  try {
    return format(timeZone);
  } catch {
    return format("UTC");
  }
}

export function tableScope(scope: ActivityResponse["scope"] | undefined, zone: string) {
  if (!scope?.from || !scope.to) return null;
  const from = new Date(scope.from);
  const through = new Date(Date.parse(scope.to) - 1);
  if (!Number.isFinite(+from) || !Number.isFinite(+through) || from > through) return null;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: zone }).formatRange(from, through);
}

function tabFor(value: string | null): Tab {
  return sections.find(([name]) => name === value)?.[0] ?? "closed";
}

function stamp(value: string | null | undefined, timezone: string, exact = false) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Unavailable";
  const format: Intl.DateTimeFormatOptions = exact
    ? { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, timeZoneName: "short" }
    : { dateStyle: "medium", timeStyle: "short" };
  try {
    return new Intl.DateTimeFormat(undefined, { ...format, timeZone: timezone }).format(new Date(value));
  } catch {
    return new Intl.DateTimeFormat(undefined, { ...format, timeZone: "UTC" }).format(new Date(value));
  }
}

function formatted(value: BrokerFields[string], currency: string) {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return "Unavailable";
  return new Intl.NumberFormat(undefined, { style: "currency", currency, signDisplay: "exceptZero" }).format(Number(value));
}

function field(value: BrokerFields[string]) {
  return value == null || value === "" ? "—" : String(value);
}

function visibleId(value: BrokerFields[string]) {
  const id = String(value ?? "");
  return /^\d+$/.test(id) && !/^0+$/.test(id) ? id : null;
}

function sideFrom(data: BrokerFields) {
  if (data.type == null) return "Unavailable";
  const type = Number(data.type);
  if ([0, 2, 4, 6].includes(type)) return "Buy";
  if ([1, 3, 5, 7].includes(type)) return "Sell";
  return "Unavailable";
}

function capitalize(value: string | null | undefined) {
  return value ? value[0].toUpperCase() + value.slice(1) : "Unavailable";
}

export function dateScope(search: URLSearchParams) {
  const scope = new URLSearchParams();
  for (const name of ["from", "to", "tz"]) {
    const value = search.get(name);
    if (value) scope.set(name, value);
  }
  return scope;
}

function brokerStatus(data: BrokerFields) {
  if (data.state === null || data.state === undefined) return "State unavailable";
  return orderStates[Number(data.state)] ?? "State unavailable";
}

function detailRoute(props: RouteProps, kind: Related["kind"], id: string, deal?: string) {
  const query = new URLSearchParams(props.search);
  if (deal) query.set("deal", deal);
  else query.delete("deal");
  return accountUrl(props.account.accountId, kind, query, id);
}

function permittedClick(event: MouseEvent<HTMLAnchorElement>) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function recordLabel(kind: Related["kind"]) {
  return { orders: "Order", positions: "Position", deals: "Deal" }[kind];
}

function SourceNotice({ state, zone }: { state: SourceState; zone: string }) {
  if (state.status === "available") return null;
  return (
    <p role="status" className="rounded-lg bg-inset px-3 py-3 text-xs text-muted">
      {states[state.status]}{state.asOf && <> · As of {stamp(state.asOf, zone)}</>}
    </p>
  );
}

// Each column's label and the server-side sort key it maps to (see _SORT_KEYS in api.py).
function columns(tab: Tab, zone: string): { label: string; key: string }[] {
  const list = (items: [string, string][]) => items.map(([label, key]) => ({ label, key }));
  if (tab === "closed") return list([["Position", "position"], ["Symbol", "symbol"], ["Side", "side"], ["Opened (" + zone + ")", "opened"], ["Closed", "closed"], ["Held", "held"], ["Net P&L", "net"], ["SL progress", "slpct"], ["TP progress", "tppct"], ["Session", "session"], ["Coverage", "coverage"]]);
  if (tab === "open") return list([["Position", "position"], ["Symbol", "symbol"], ["Side", "side"], ["Opened (" + zone + ")", "opened"], ["Lots", "lots"], ["Entry", "entry"], ["Current price", "price"], ["Floating P&L", "floating"], ["Stop loss", "sl"], ["Take profit", "tp"], ["SL progress", "slpct"], ["TP progress", "tppct"]]);
  if (tab === "orders" || tab === "pending") return list([["Order ticket", "ticket"], ["Symbol", "symbol"], ["Side", "side"], ["Type", "type"], ["Requested price", "requested"], ["Requested lots", "lots"], ["Unfilled lots", "unfilled"], ["Status", "status"], [tab === "pending" ? "Placed" : "Completed", "completed"]]);
  if (tab === "deals") return list([["Deal ID", "id"], ["Symbol", "symbol"], ["Side", "side"], ["Execution", "execution"], ["Executed (" + zone + ")", "executed"], ["Fill price", "price"], ["Lots", "lots"], ["Gross P&L", "gross"]]);
  return list([[tab === "daily" ? "Trading day" : "Trading month", "period"], ["Deals", "deals"], ["Net P&L", "net"]]);
}

// The column each tab is ordered by until a header is clicked: newest first.
const defaultSortKey: Record<Tab, string> = { closed: "closed", open: "opened", orders: "completed", pending: "completed", deals: "executed", daily: "period", monthly: "period" };
const textSortKeys = ["symbol", "side", "session", "coverage", "status", "type", "period"];

function rowKey(row: ActivityRow) {
  return "positionId" in row ? row.positionId : "id" in row ? row.id : row.period;
}

function orderType(data?: BrokerFields) {
  if (data?.type == null) return "Unavailable";
  return ["Market", "Market", "Limit", "Limit", "Stop", "Stop", "Stop limit", "Stop limit", "Close by"][Number(data.type)] ?? "Unavailable";
}

// How much of the entry-to-level distance the current price covered, 0 to 100; a level of 0 means none is set.
function distance(level: BrokerFields[string], price: BrokerFields[string], entry: BrokerFields[string]) {
  const target = Number(level), now = Number(price), start = Number(entry);
  if (!target || !now || !start || target === start) return null;
  return String(Math.min(100, Math.max(0, (now - start) / (target - start) * 100)));
}

function levelPercent(value: string | null | undefined) {
  return value == null || !Number.isFinite(Number(value)) ? "—" : Number(value).toFixed(1) + "%";
}

function rowCells(row: ActivityRow, tab: Tab, zone: string, currency: string): ReactNode[] {
  if ("positionId" in row) return [
    <strong>{field(row.symbol)}</strong>, capitalize(row.side), tableStamp(row.openedAt, zone), tableStamp(row.closedAt, zone),
    duration(row.durationSeconds), amountCell(row.netRealized, currency), levelPercent(row.slPercent), levelPercent(row.tpPercent), row.sessionLabel || "—", row.coverage ? capitalize(row.coverage) : "—",
  ];
  if ("period" in row) return [row.deals, amountCell(row.net, currency)];
  const { data } = row;
  if (tab === "open") return [
    <strong>{field(data.symbol)}</strong>, sideFrom(data), tableStamp(row.at, zone), field(data.volume),
    field(data.price_open), field(data.price_current), amountCell(data.profit, currency), field(data.sl), field(data.tp), levelPercent(distance(data.sl, data.price_current, data.price_open)), levelPercent(distance(data.tp, data.price_current, data.price_open)),
  ];
  if (tab === "deals") return [
    <strong>{field(data.symbol)}</strong>, data.type === 2 ? "—" : sideFrom(data),
    data.type === 2 ? "Balance movement" : ["Open or add", "Exit", "Reverse", "Close by"][Number(data.entry)] ?? "—",
    tableStamp(row.at, zone), field(data.price), field(data.volume), amountCell(data.profit, currency),
  ];
  return [
    <strong>{field(data.symbol)}</strong>, sideFrom(data), orderType(data), field(data.price_open),
    field(data.volume_initial), field(data.volume_current), <span className="rounded-md bg-inset px-2 py-1">{brokerStatus(data)}</span>,
    tableStamp(row.at, zone),
  ];
}

function rowLink(props: RouteProps, row: ActivityRow, tab: Tab, scope: ActivityResponse["scope"] | undefined) {
  const id = rowKey(row);
  if (tab === "closed" || tab === "open") return detailRoute(props, "positions", id);
  if (tab === "orders" || tab === "pending") return detailRoute(props, "orders", id);
  if (tab === "deals") return detailRoute(props, "deals", id);
  const query = dateScope(props.search);
  const period = new Date((tab === "monthly" ? id + "-01" : id) + "T00:00:00Z");
  if (tab === "monthly") period.setUTCMonth(period.getUTCMonth() + 1);
  else period.setUTCDate(period.getUTCDate() + 1);
  const ending = period.toISOString().slice(0, 10);
  const beginning = tab === "monthly" ? id + "-01" : id;
  const zone = scope?.timezone ?? props.account.reportingZone;
  const dateLabel = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  query.set("tab", "deals");
  query.set("tz", zone);
  query.set("from", scope && dateLabel.format(new Date(scope.from)) >= beginning ? scope.from : beginning);
  query.set("to", scope && dateLabel.format(new Date(scope.to)) <= ending ? scope.to : ending);
  return accountUrl(props.account.accountId, "activity", query);
}

function FilterSelect({ name, label, placeholder, options, search, onChange }: {
  name: string; label: string; placeholder: string; options: readonly string[];
  search: URLSearchParams; onChange: (value: string) => void;
}) {
  return <FieldGroup label={label}><Dropdown label={label} name={name} value={search.get(name) ?? ""} onValueChange={onChange}
    options={[{ value: "", label: placeholder }, ...options.map((value) => ({ value, label: filterLabel(name, value) }))]} /></FieldGroup>;
}

function filterLabel(name: string, value: string) {
  if (name === "cohort") {
    const distributionLabels: Record<string, string> = {
      "giveback:0to100": "Giveback up to 100",
      "giveback:100to250": "Giveback over 100 to 250",
      "giveback:over250": "Giveback over 250",
      "timeInProfit:under15": "In profit under 15 min",
      "timeInProfit:15to60": "In profit 15–60 min",
      "timeInProfit:over60": "In profit over 60 min",
    };
    return cohortNames[value] ?? distributionLabels[value] ?? value;
  }
  if (name === "status") return orderStates[orderStateFilters.indexOf(value)] ?? value;
  if (name === "result" && value === "flat") return "Break-even";
  if (name === "result" || name === "side") return capitalize(value);
  return name === "hour" && /^\d{1,2}$/.test(value) ? value.padStart(2, "0") + ":00" : value;
}

export function Activity(props: RouteProps) {
  const { account, search, navigate, revision } = props;
  const tab = tabFor(search.get("tab"));
  const activeHref = accountUrl(account.accountId, "activity", search);
  const toPerformance = tab === "daily" || tab === "monthly";
  useEffect(() => { if (toPerformance) navigate(accountUrl(account.accountId, "performance", search), true); }, [toPerformance]);
  const path = accountApi(account.accountId, "activity", search);
  const resource = useResource<ActivityResponse>(path, revision);
  const zone = resource.data?.scope.timezone ?? account.reportingZone;
  const epoch = useRef(0);
  const [pendingDeal, setPendingDeal] = useState<string | null>(null);
  const filters = Object.keys(filterNames) as (keyof typeof filterNames)[];
  const offset = Math.max(0, Number(search.get("offset")) || 0);
  const limit = Math.max(1, Math.min(250, Number(search.get("limit")) || 20));
  const active = filters.filter((key) => search.has(key));

  useEffect(() => {
    setPendingDeal(null);
    return () => { epoch.current += 1; };
  }, [activeHref]);

  useEffect(() => {
    const id = history.state?.activitySelected;
    if (typeof id === "string" && resource.data) {
      document.getElementById("activity-" + id)?.focus({ preventScroll: true });
    }
  }, [resource.data]);

  function change(name: string, value: string) {
    const query = new URLSearchParams(search);
    if (name !== "offset") query.delete("offset");
    if (value) query.set(name, value);
    else query.delete(name);
    navigate(accountUrl(account.accountId, "activity", query));
  }

  function searchRows(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    change("q", String(values.get("q") ?? "").trim());
  }

  async function openRow(event: MouseEvent<HTMLAnchorElement>, row: ActivityRow, href: string) {
    if (!permittedClick(event)) return;
    event.preventDefault();
    const id = rowKey(row);
    const currentEpoch = ++epoch.current;
    let target = href;
    if (tab === "deals" && "id" in row) {
      setPendingDeal(id);
      try {
        const deal = await get<BrokerRow>(accountApi(account.accountId, "deals/" + encodeURIComponent(id)));
        const confirmed = deal.related?.find(({ kind }) => kind === "orders" || kind === "positions");
        if (confirmed) target = detailRoute(props, confirmed.kind, confirmed.id, id);
      } catch {
        // The deal page can report unavailable evidence if the linkage lookup failed.
      }
      if (epoch.current !== currentEpoch) return;
      setPendingDeal(null);
    }
    history.replaceState({ ...history.state, activitySelected: id }, "");
    navigate(target);
    if (tab !== "daily" && tab !== "monthly") {
      history.replaceState({ ...history.state, activityOrigin: activeHref }, "");
    }
  }

  const records = resource.data;
  const empty = records?.count === 0;
  const period = tab === "daily" || tab === "monthly";
  const positions = tab === "closed" || tab === "open";
  const listTitle = ({
    closed: "Closed positions", open: "Open positions", orders: "Broker orders", pending: "Pending orders",
    deals: "Deals", daily: "Daily summary", monthly: "Monthly summary",
  })[tab];
  const searchTitle = positions ? "Search positions" : "Search " + (tab === "pending" ? "orders" : tab);
  const pnl = positions && records?.state.status === "available" && records.count === records.rows.length
    ? records?.rows.map((row) => "positionId" in row ? row.netRealized : "data" in row ? row.data.profit : null)
    : undefined;
  const hasPnl = pnl && pnl.length > 0 && pnl.every((value) => value != null && value !== "" && Number.isFinite(Number(value)));
  const net = hasPnl ? pnl.reduce<number>((total, value) => total + Number(value), 0) : null;
  const winRate = tab === "closed" && hasPnl ? pnl.filter((value) => Number(value) > 0).length / pnl.length : null;
  const selectedTab = tab === "pending" ? "orders" : tab;
  const tableColumns = columns(tab, zone);
  const picked = usePicked(account.accountId);
  const pickPage: Picked["page"] = tab === "orders" || tab === "pending" ? "orders" : tab === "deals" ? "deals" : "positions";
  const pickLabel = (row: ActivityRow) => {
    const symbol = "positionId" in row ? row.symbol : "data" in row ? row.data.symbol : null;
    return pickPage[0].toUpperCase() + pickPage.slice(1, -1) + " #" + rowKey(row) + (symbol ? " · " + symbol : "");
  };
  const pageItems: Picked[] = (resource.data?.rows ?? []).map((row) => ({ page: pickPage, id: rowKey(row), label: pickLabel(row) }));
  const pickedKeys = new Set(picked.map(pickedKey));
  const pagePicked = pageItems.filter((item) => pickedKeys.has(pickedKey(item))).length;
  const allOnPage = pageItems.length > 0 && pagePicked === pageItems.length;
  const headerBox = useRef<HTMLInputElement>(null);
  useEffect(() => { if (headerBox.current) headerBox.current.indeterminate = pagePicked > 0 && !allOnPage; }, [pagePicked, allOnPage]);
  const [choosing, setChoosing] = useState(false);
  const [gathering, setGathering] = useState(false);
  const matching = resource.data?.count ?? 0;
  function toggleAllOnPage() {
    if (allOnPage) removeManyPicked(account.accountId, pageItems);
    else if (matching > pageItems.length) setChoosing(true);
    else addPicked(account.accountId, pageItems);
  }
  async function selectEverything() {
    setGathering(true);
    try {
      const query = new URLSearchParams(search);
      query.delete("offset");
      query.delete("limit");
      query.set("ids", "1");
      const everything = await get<{ ids: string[] }>(accountApi(account.accountId, "activity", query));
      addPicked(account.accountId, everything.ids.map((id) => ({ page: pickPage, id, label: pickPage[0].toUpperCase() + pickPage.slice(1, -1) + " #" + id })));
      setChoosing(false);
    } finally {
      setGathering(false);
    }
  }
  function viewSideBySide() {
    const query = dateScope(search);
    query.set("items", picked.map(pickedKey).join(","));
    navigate(accountUrl(account.accountId, "view", query));
  }
  const sortParam = search.get("sort");
  const sort: SortState = sortParam === "oldest" ? { key: defaultSortKey[tab], dir: "asc" }
    : tableColumns.some(({ key }) => key === sortParam) ? { key: sortParam!, dir: search.get("dir") === "asc" ? "asc" : "desc" }
    : { key: defaultSortKey[tab], dir: "desc" };
  function sortBy(key: string) {
    const query = new URLSearchParams(search);
    query.delete("offset");
    query.set("sort", key);
    query.set("dir", sort.key === key ? (sort.dir === "asc" ? "desc" : "asc") : textSortKeys.includes(key) ? "asc" : "desc");
    navigate(accountUrl(account.accountId, "activity", query));
  }
  const scopeLabel = tab === "open" && records?.state.asOf ? "Snapshot as of " + tableStamp(records.state.asOf, zone)
    : tab === "deals" ? "Broker executions and trading costs" : tableScope(records?.scope, zone) ?? account.label;
  const [filtersOpen, setFiltersOpen] = useState(false);
  function clearFilters() {
    const query = dateScope(search);
    query.set("tab", tab);
    navigate(accountUrl(account.accountId, "activity", query));
  }
  return (
    <section className="grid min-w-0 gap-(--space-page-title)">
      <header><h1 className={headingClass}>Trading activity</h1></header>
      <section className="grid min-w-0 gap-(--space-item)" aria-label="Activity records" aria-busy={resource.loading}>
        <SegmentedControl label="Activity views" value={selectedTab}
          items={sections.filter(([name]) => !["pending", "daily", "monthly"].includes(name)).map(([name, label]) => {
            const query = dateScope(search);
            query.set("tab", name);
            return { value: name, label, href: accountUrl(account.accountId, "activity", query) };
          })} />
        <div className="grid gap-(--space-sub-heading)">
          <div className="relative flex flex-wrap items-end gap-3">
            {!period && <form onSubmit={searchRows} className="grid w-full max-w-57 gap-(--space-tight)">
              <label className="text-xs font-semibold" htmlFor="activity-search">{searchTitle}</label>
              <div className="relative">
                <Input type="search" id="activity-search" className="w-full pr-10!" name="q" key={search.get("q") ?? ""}
                  defaultValue={search.get("q") ?? ""} placeholder="Ticket or symbol" />
                <button type="submit" className="absolute inset-y-0 right-0 grid w-10 place-items-center text-muted hover:text-foreground" aria-label="Search"><Search size={15} aria-hidden="true" /></button>
              </div>
            </form>}
            <Button onClick={() => setFiltersOpen(true)} aria-haspopup="dialog"><SlidersHorizontal size={15} aria-hidden="true" />{active.length ? "Filters (" + active.length + ")" : "Filters"}</Button>
            {filtersOpen && <Modal side size="sm" label="Filters" onClose={() => setFiltersOpen(false)}>
              <div className="grid content-start gap-8 p-8">
                <h2 className="pr-10 text-xl font-semibold">Filters</h2>
                {["closed", "open", "orders", "pending"].includes(tab) && <div className="grid gap-6 border-t border-divider pt-8"><FilterSelect name="side" label="Side" placeholder="All sides" options={["buy", "sell"]} search={search} onChange={(value) => change("side", value)} /></div>}
                {tab === "closed" && <div className="grid gap-6 border-t border-divider pt-8">
                  <FilterSelect name="result" label="Result" placeholder="All results" options={["win", "loss", "flat"]} search={search} onChange={(value) => change("result", value)} />
                  <FilterSelect name="cohort" label="Profit path" placeholder="All profit paths" options={Object.keys(cohortNames)} search={search} onChange={(value) => change("cohort", value)} />
                </div>}
                {["orders", "pending"].includes(tab) && <div className="grid gap-6 border-t border-divider pt-8">
                  <FilterSelect name="status" label="Orders by status" placeholder="All statuses" options={orderStateFilters} search={search} onChange={(value) => change("status", value)} />
                  <Field label="Order source" htmlFor="activity-order-source">
                    <Dropdown id="activity-order-source" label="Order source" value={tab} onValueChange={(value) => {
                      const query = dateScope(search);
                      query.set("tab", value);
                      navigate(accountUrl(account.accountId, "activity", query));
                    }} options={[{ value: "orders", label: "Broker history" }, { value: "pending", label: "Pending orders" }]} />
                  </Field>
                </div>}
                {period && <form onSubmit={searchRows} className="grid gap-(--space-tight) border-t border-divider pt-8">
                  <label className="text-xs font-semibold" htmlFor="activity-period-search">Search {tab === "daily" ? "days" : "months"}</label>
                  <div className="relative">
                    <Input type="search" id="activity-period-search" className="w-full pr-10!" name="q" key={search.get("q") ?? ""}
                      defaultValue={search.get("q") ?? ""} placeholder={tab === "daily" ? "YYYY-MM-DD" : "YYYY-MM"} />
                    <button type="submit" className="absolute inset-y-0 right-0 grid w-10 place-items-center text-muted hover:text-foreground" aria-label="Search"><Search size={15} aria-hidden="true" /></button>
                  </div>
                </form>}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-8">
                  <Button variant="quiet" disabled={!active.length} onClick={clearFilters}>Clear filters</Button>
                  <Button onClick={() => setFiltersOpen(false)}>Done</Button>
                </div>
              </div>
            </Modal>}
          </div>
          {active.length > 0 && <div className="flex flex-wrap items-center gap-2" aria-label="Applied filters">
            {active.map((name) => <button key={name} type="button" className="status-chip" onClick={() => change(name, "")}
              aria-label={"Remove " + filterNames[name] + " filter"}>
              {filterNames[name]} · {filterLabel(name, search.get(name) ?? "")}<X size={12} aria-hidden="true" />
            </button>)}
            <Button variant="quiet" onClick={clearFilters}>Clear filters</Button>
          </div>}
        </div>
        {positions && records && !empty && <dl className="grid gap-(--space-item) sm:grid-cols-3">
          <Metric label={active.length ? "Matching positions" : listTitle} value={records.count.toLocaleString()} />
          {winRate != null && <Metric label="Win rate" value={new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(winRate)} />}
          {net != null && <Metric label={tab === "closed" ? "Net P&L" : "Floating P&L"} value={amountCell(net, account.currency)} />}
          {tab === "open" && records.state.asOf && <Metric label="Snapshot" value={tableStamp(records.state.asOf, zone)} />}
        </dl>}
        <section className="grid min-w-0 gap-(--space-heading-content) border-t border-divider pt-(--space-section-half)" aria-label={listTitle}>
          <header className="grid gap-(--space-title-caption)">
            <h2 className="text-xl font-bold">{listTitle}</h2>
            <p className="text-xs text-muted">{scopeLabel} · {zone} · {account.currency}</p>
          </header>
          {resource.error && <p role="alert" className="px-4 py-3 text-sm text-danger">{resource.error}</p>}
          {resource.loading && !resource.data && <p role="status" className="px-4 py-3 text-muted">Loading activity…</p>}
          {resource.data && <>
            <SourceNotice state={resource.data.state} zone={zone} />
            {empty ? <div className="grid min-h-[280px] place-content-center gap-2 px-4 text-center">
              <strong className="text-xl">{active.length ? "No matching " + (positions ? "positions" : tab === "deals" ? "deals" : "records") : tab === "open" ? "No open positions" : tab === "deals" ? "No deal history to show" : "No records to show"}</strong>
              <p className="text-sm text-muted">{resource.data.state.status !== "available"
                ? "No records can be confirmed from the available source."
                : active.length ? "Try another ticket, symbol or filter." : "There are no records in this view."}</p>
              {active.length > 0 && <Button variant="quiet" className="justify-self-center" onClick={clearFilters}>Clear filters</Button>}
            </div> : <ScrollTable>
              <table className={tableClass}>
                <caption className="sr-only">{sections.find(([id]) => id === tab)?.[1]}</caption>
                <thead><tr>{!period && <th scope="col" className="w-10"><input ref={headerBox} type="checkbox" className="size-4 cursor-pointer accent-[var(--analytics-accent)]" checked={allOnPage} onChange={toggleAllOnPage} aria-label="Select all records in this view" /></th>}{tableColumns.map(({ label, key }) => <SortTh key={key} id={key} label={label} sort={sort} onSort={sortBy} />)}</tr></thead>
                <tbody>{resource.data.rows.map((row) => {
                  const id = rowKey(row);
                  const shown = "data" in row && tab === "open" ? visibleId(row.data.ticket) ?? id : id;
                  const href = rowLink(props, row, tab, resource.data?.scope);
                  const item: Picked = { page: pickPage, id, label: pickLabel(row) };
                  const isPicked = picked.some((entry) => pickedKey(entry) === pickedKey(item));
                  return <tr key={id} className={isPicked ? "bg-inset" : undefined}>
                    {!period && <td className="w-10"><input type="checkbox" className="size-4 cursor-pointer accent-[var(--analytics-accent)] disabled:cursor-not-allowed"
                      checked={isPicked} aria-label={"Select " + item.label}
                      onChange={() => togglePicked(account.accountId, item)} /></td>}
                    <td><a id={"activity-" + id} href={href} className="ha-link whitespace-nowrap tabular-nums"
                      onClick={(event) => void openRow(event, row, href)} aria-busy={pendingDeal === id}>
                      {period ? shown : "#" + shown}<ArrowRight size={13} aria-hidden="true" />
                    </a></td>
                    {rowCells(row, tab, zone, account.currency).map((value, index) =>
                      <td key={index} className="whitespace-nowrap tabular-nums">{value}</td>)}
                  </tr>;
                })}</tbody>
              </table>
            </ScrollTable>}
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-1">
              <p className="text-xs text-muted">
                {resource.data.rows.length > 0 ? `${offset + 1}–${offset + resource.data.rows.length} of ${resource.data.count} records` : `${resource.data.count} records`}
              </p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="flex items-center gap-2 text-xs text-muted">Rows per page
                  <Dropdown label="Rows per page" value={String(limit)} options={[10, 20, 50, 100].map((size) => ({ value: String(size), label: String(size) }))} onValueChange={(value) => change("limit", value)} />
                </span>
                {(offset > 0 || resource.data.nextOffset != null) && <div className="flex gap-2">
                  <Button disabled={!offset} onClick={() => change("offset", String(Math.max(0, offset - limit)))}><ChevronLeft size={15} aria-hidden="true" />Previous</Button>
                  <Button disabled={resource.data.nextOffset == null} onClick={() => change("offset", String(resource.data?.nextOffset))}>Next<ChevronRight size={15} aria-hidden="true" /></Button>
                </div>}
              </div>
            </div>
          </>}
          {picked.length > 0 && <div className="sticky bottom-4 z-30 mt-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-divider bg-panel p-3 shadow-lg" role="region" aria-label="Selected records">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <strong className="text-xs">{picked.length} selected</strong>
              <ul className="flex min-w-0 flex-wrap items-center gap-2">
                {picked.slice(0, 3).map((entry) => <li key={pickedKey(entry)}>
                  <button type="button" className="status-chip" onClick={() => removePicked(account.accountId, entry)} aria-label={"Remove " + entry.label + " from the selection"}>{entry.label}<X size={12} aria-hidden="true" /></button>
                </li>)}
                {picked.length > 3 && <li className="text-xs text-muted">+{picked.length - 3} more</li>}
              </ul>
            </div>
            <div className="flex items-center gap-2">
              {(picked.length < 2 || picked.length > maxCompare) && <span className="text-xs text-muted">Pick 2 to {maxCompare} to view side by side</span>}
              <Button variant="quiet" onClick={() => clearPicked(account.accountId)}>Clear</Button>
              <span className="h-5 w-px bg-divider" aria-hidden="true" />
              <Button variant="quiet" disabled={picked.length < 2 || picked.length > maxCompare} onClick={viewSideBySide}>View side by side</Button>
            </div>
          </div>}
          {choosing && <Modal size="sm" label="Select records" onClose={() => setChoosing(false)}>
            <div className="grid gap-4 p-6">
              <h2 className="pr-12 text-xl font-semibold">Select records</h2>
              <p className="text-sm text-muted">{matching.toLocaleString()} records match this view, and {pageItems.length} are on this page.</p>
              <div className="grid gap-2">
                <Button onClick={() => { addPicked(account.accountId, pageItems); setChoosing(false); }}>Select the {pageItems.length} in this view</Button>
                <Button disabled={gathering} onClick={() => void selectEverything()}>{gathering ? "Selecting…" : `Select all ${matching.toLocaleString()} that match`}</Button>
              </div>
            </div>
          </Modal>}
        </section>
      </section>
    </section>
  );
}

function RawFields({ data }: { data?: BrokerFields | null }) {
  if (!data || Object.keys(data).length === 0) return <p className="text-sm text-muted">Field values are unavailable for this record.</p>;
  return <dl className="grid min-w-0 gap-x-6 md:grid-cols-2">
    {Object.entries(data).sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => <div key={name} className="grid min-w-0 grid-cols-2 gap-3 border-t border-divider px-3 py-3 text-xs first:border-t-0 md:[&:nth-child(2)]:border-t-0">
      <dt className="break-words text-muted">{name}</dt><dd className="break-words tabular-nums">{field(value)}</dd>
    </div>)}
  </dl>;
}

export function TradeDetail(props: RouteProps & { review?: ReactNode; news?: ReactNode; note?: ReactNode }) {
  const kind = props.page === "positions" || props.page === "deals" ? props.page : "orders";
  const scope = kind === "positions" ? "position" : kind === "orders" ? "order" : "deal"; // each page type remembers its own open sections
  const { account, recordId, search, revision } = props;
  const selectedDeal = search.get("deal");
  const resource = useResource<Position | BrokerRow>(recordId ? accountApi(account.accountId, kind + "/" + encodeURIComponent(recordId)) : null, revision);
  const route = accountUrl(account.accountId, "activity", search);
  const origin = typeof history.state?.activityOrigin === "string" && (
    history.state.activityOrigin === route.split("?")[0] || history.state.activityOrigin.startsWith(route.split("?")[0] + "?")
  ) ? history.state.activityOrigin as string : null;
  const backParams = new URLSearchParams(search);
  backParams.delete("deal");
  if (!backParams.has("tab")) backParams.set("tab", kind === "positions" ? "closed" : kind);
  const back = origin ?? accountUrl(account.accountId, "activity", backParams);
  const zone = search.get("tz") || account.reportingZone;
  const position = resource.data && "positionId" in resource.data ? resource.data : undefined;
  const broker = resource.data && "id" in resource.data ? resource.data : undefined;
  const data = broker?.data;
  const status = position ? capitalize(position.state) : data && kind === "orders" ? brokerStatus(data) : "Broker record";
  const related = resource.data?.related ?? [];
  const positionEvents = position?.events ?? [];
  const fillEvents = broker?.events ?? [];
  const num = (value: unknown) => value == null || !Number.isFinite(Number(value)) ? null : Number(value);
  const eventRows = useTableSort(positionEvents, {
    deal: (event) => num(event.dealId), order: (event) => num(event.orderTicket), time: (event) => event.at ? Date.parse(event.at) : null, event: (event) => entryNames[event.entryKind] ?? "Broker event",
    price: (event) => num(event.raw?.price), lots: (event) => num(event.raw?.volume), net: (event) => num(event.bookedNet),
  }, null, ["event"]);
  const fillRows = useTableSort(fillEvents, {
    deal: (event) => num(event.id), time: (event) => event.at ? Date.parse(event.at) : null, price: (event) => num(event.data.price),
    lots: (event) => num(event.data.volume), profit: (event) => num(event.data.profit),
  });
  const symbols = position?.symbol ?? (typeof data?.symbol === "string" ? data.symbol : null);
  const side = position ? capitalize(position.side ?? (position.raw ? sideFrom(position.raw).toLowerCase() : null)) : data ? sideFrom(data) : null;
  const opening = positionEvents.find((event) => event.entryKind === "in");
  const openingOrder = related.find((item) => item.kind === "orders" && item.id === opening?.orderTicket);
  const linkedPosition = related.find((item) => item.kind === "positions");
  const headerLink = openingOrder ?? linkedPosition;
  const eventHeading = position ? "Position timeline" : kind === "orders" ? "Order lifecycle" : "Event history";
  const positionPnl = position?.state === "open" ? position.floatingPnl : position?.netRealized;
  const description = [
    symbols, side, kind === "orders" ? orderType(data) : null,
    position?.openedAt ? <span className="whitespace-nowrap">{tableStamp(position.openedAt, zone)}</span> : account.label, position?.sessionLabel,
  ];
  const fills = fillEvents.filter(({ data }) => data.type === 0 || data.type === 1).map(({ data }) => ({
    volume: Number(data.volume),
    price: Number(data.price),
  }));
  const completeFillPrices = fills.length > 0 && fills.every(({ volume, price }) => volume > 0 && Number.isFinite(price) && price > 0);
  const averageFill = completeFillPrices
    ? fills.reduce((total, { volume, price }) => total + volume * price, 0) / fills.reduce((total, { volume }) => total + volume, 0)
    : null;
  const exits = positionEvents.filter(({ entryKind }) => entryKind === "out" || entryKind === "outBy");
  const validExits = position?.coverage === "available" && exits.length > 0 && !positionEvents.some(({ entryKind }) => entryKind === "inOut") &&
    exits.every(({ raw }) => Number(raw?.volume) > 0 && Number(raw?.price) > 0);
  const averageExit = validExits
    ? exits.reduce((total, { raw }) => total + Number(raw?.volume) * Number(raw?.price), 0) / exits.reduce((total, { raw }) => total + Number(raw?.volume), 0)
    : null;
  const fillVolume = fills.length > 0 && fills.every(({ volume }) => Number.isFinite(volume) && volume > 0)
    ? fills.reduce((total, { volume }) => total + volume, 0) : null;
  const quantity = new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 });

  function relatedHref(item: Related) {
    return detailRoute(props, item.kind, item.id);
  }

  return (
    <article className="grid min-w-0 gap-(--space-page-title)">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid min-w-0 gap-(--space-title-caption)">
          {!embedded && <a className="inline-flex w-fit items-center gap-2 text-xs font-semibold text-muted hover:text-foreground" href={back}
            onClick={(event) => { if (origin && permittedClick(event)) { event.preventDefault(); history.back(); } }}>
            <ArrowLeft size={14} aria-hidden="true" />Trading Activity
          </a>}
          <div className="flex flex-wrap items-center gap-3">
            <h1 className={headingClass}>{recordLabel(kind)}{recordId ? " #" + recordId : " detail"}</h1>
            {resource.data && <span className={"rounded-md bg-inset px-3 py-1.5 text-xs font-semibold " + (status === "Filled" ? "text-[var(--analytics-success)]" : "text-muted")}>{status}</span>}
          </div>
          {resource.data && <Meta className="text-sm text-muted" items={description} />}
        </div>
        {resource.data && <div className="flex flex-wrap items-center gap-3">
          {headerLink && <a className="ha-link" href={relatedHref(headerLink)}>
            {openingOrder ? "View opening order" : "Position #" + linkedPosition?.id}<ArrowRight size={14} aria-hidden="true" />
          </a>}
        </div>}
      </header>
      {resource.loading && !resource.data && <p role="status" className="text-muted">Loading broker record…</p>}
      {(resource.error || !recordId) && <p role="alert" className="text-sm text-danger">{resource.error ?? "No broker record was selected."}</p>}
      {resource.data && <>
        <section className="grid gap-(--space-item)" aria-label="Record summary">
          {position?.coverage && position.coverage !== "available" && <p role="status" className="text-xs text-muted">{states[position.coverage]}</p>}
          <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11.5rem),1fr))] gap-(--space-item)">
            {position ? <>
              <Metric label={position.state === "open" ? "Floating P&L" : "Net P&L"} value={amountCell(positionPnl, account.currency)}
                caption={position.state === "closed" && positionPnl != null ? "After recorded costs" : undefined} />
              <Metric label={position.state === "open" ? "Opened" : "Time held"} value={position.state === "open" ? tableStamp(position.openedAt, zone) : duration(position.durationSeconds)} />
              <Metric label="Entry price" value={field(position.state === "open" ? position.raw?.price_open ?? opening?.raw?.price : opening?.raw?.price)}
                caption={position.state === "closed" && opening?.raw?.volume != null ? field(opening.raw.volume) + " lots at first fill" : undefined} />
              {position.state === "open" ? <Metric label="Signed lots" value={field(position.signedLots)} /> :
                <Metric label="Avg. exit price" value={averageExit == null ? "—" : quantity.format(averageExit)}
                  caption={averageExit == null ? undefined : exits.length + (exits.length === 1 ? " closing fill" : " closing fills")} />}
            </> : kind === "orders" ? <>
              <Metric label="Requested price" value={field(data?.price_open)} />
              <Metric label="Average fill price" value={averageFill == null ? "—" : quantity.format(averageFill)} />
              <Metric label="Fill progress" value={fillVolume == null || data?.volume_initial == null ? "—" : quantity.format(fillVolume) + " / " + field(data.volume_initial)} caption={fillVolume == null || data?.volume_initial == null ? undefined : "lots"} />
              <Metric label="Recorded fills" value={fills.length} />
            </> : <>
              <Metric label="Booked profit" value={amountCell(data?.profit, account.currency)} />
              <Metric label="Executed" value={tableStamp(broker?.at, zone)} />
              <Metric label="Fill price" value={field(data?.price ?? data?.price_open)} />
              <Metric label="Volume" value={field(data?.volume)} />
            </>}
          </dl>
        </section>
        <div className="ha-section-stack mt-[calc(var(--space-section)-var(--space-page-title))]">
        {props.review}
        <CollapsibleSection scope={scope} id="lifecycle" title={eventHeading} description={<>Confirmed broker events · {zone}</>}>
          {positionEvents.length > 0 || fillEvents.length > 0 ? <ol className="grid">
            {[...positionEvents, ...fillEvents].map((event) => {
              const lifecycle = "dealId" in event;
              const raw = lifecycle ? event.raw : event.data;
              const id = lifecycle ? event.dealId : event.id;
              const title = lifecycle ? entryNames[event.entryKind] ?? "Broker event" : "Fill";
              return <li key={id} className={"grid min-w-0 grid-cols-[max-content_0.75rem_minmax(0,1fr)] gap-x-3 last:[&_.timeline-line]:hidden sm:grid-cols-[8.25rem_0.75rem_minmax(0,1fr)] " + (id === selectedDeal ? "rounded-lg bg-inset" : "")} aria-current={id === selectedDeal ? "true" : undefined}>
                <time className="py-3 text-xs font-semibold whitespace-nowrap text-muted tabular-nums" dateTime={event.at ?? undefined}>{tableStamp(event.at, zone)}</time>
                <span className="relative flex justify-center" aria-hidden="true">
                  <span className="timeline-line absolute top-5 -bottom-5 w-px bg-divider" />
                  <span className="relative mt-4 size-2 rounded-full bg-muted" />
                </span>
                <div className="grid min-w-0 gap-1 py-3">
                  <strong className="text-sm">{title}</strong>
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <a className="ha-link tabular-nums" href={relatedHref({ kind: "deals", id })}>Deal #{id}<ArrowRight size={12} aria-hidden="true" /></a>
                    {raw?.price != null && <span>Price {field(raw.price)}</span>}
                    {raw?.volume != null && <span>{field(raw.volume)} lots</span>}
                    {(lifecycle ? event.bookedNet : raw?.profit) != null && <span>{lifecycle ? "Booked net " : "Booked profit "}{amountCell(lifecycle ? event.bookedNet : raw?.profit, account.currency)}</span>}
                  </p>
                </div>
              </li>;
            })}
          </ol> : <p className="text-sm text-muted">{kind === "orders" ? "No linked fills are available for this order." : "No additional timeline events are recorded."}</p>}
        </CollapsibleSection>
        {positionEvents.length > 0 && <CollapsibleSection scope={scope} id="orders-and-deals" title="Orders and deals">
          <ScrollTable><table className={tableClass}>
            <thead><tr>{[["deal", "Deal"], ["order", "Order"], ["time", "Time"], ["event", "Event"], ["price", "Price"], ["lots", "Lots"], ["net", "Booked net"]].map(([key, name]) => <SortTh key={key} id={key} label={name} sort={eventRows.sort} onSort={eventRows.onSort} />)}</tr></thead>
            <tbody>{eventRows.rows.map((event) => {
              const order = related.find((item) => item.kind === "orders" && item.id === event.orderTicket);
              return <tr key={event.dealId} className={event.dealId === selectedDeal ? "bg-inset" : undefined}>
                <td><a className="ha-link whitespace-nowrap tabular-nums" href={relatedHref({ kind: "deals", id: event.dealId })}>#{event.dealId}<ArrowRight size={12} aria-hidden="true" /></a></td>
                <td>{order ? <a className="ha-link whitespace-nowrap tabular-nums" href={relatedHref(order)}>#{order.id}<ArrowRight size={12} aria-hidden="true" /></a> : field(event.orderTicket)}</td>
                <td className="whitespace-nowrap">{stamp(event.at, zone, true)}</td>
                <td className="whitespace-nowrap">{entryNames[event.entryKind] ?? "Broker event"}</td>
                <td>{field(event.raw?.price)}</td>
                <td>{field(event.raw?.volume)}</td>
                <td className="whitespace-nowrap">{amountCell(event.bookedNet, account.currency)}</td>
              </tr>;
            })}</tbody>
          </table></ScrollTable>
        </CollapsibleSection>}
        {kind === "orders" && fillEvents.length > 0 && <CollapsibleSection scope={scope} id="fills" title="Fills">
          <ScrollTable><table className={tableClass}>
            <thead><tr>{[["deal", "Deal"], ["time", "Time"], ["price", "Fill price"], ["lots", "Lots"], ["profit", "Booked profit"]].map(([key, name]) => <SortTh key={key} id={key} label={name} sort={fillRows.sort} onSort={fillRows.onSort} />)}</tr></thead>
            <tbody>{fillRows.rows.map((event) => <tr key={event.id} className={event.id === selectedDeal ? "bg-inset" : undefined}>
              <td><a className="ha-link whitespace-nowrap tabular-nums" href={relatedHref({ kind: "deals", id: event.id })}>#{event.id}<ArrowRight size={12} aria-hidden="true" /></a></td>
              <td className="whitespace-nowrap">{stamp(event.at, zone, true)}</td>
              <td>{field(event.data.price)}</td>
              <td>{field(event.data.volume)}</td>
              <td className="whitespace-nowrap">{amountCell(event.data.profit, account.currency)}</td>
            </tr>)}</tbody>
          </table></ScrollTable>
        </CollapsibleSection>}
        {kind === "orders" && props.news}
        <CollapsibleSection scope={scope} id="mt5-properties" title="MT5 properties"><div className="[&>dl+dl]:border-t [&>dl+dl]:border-divider">
          {position && <RawFields data={{
            "Position ticket": position.positionTicket, "Opened": stamp(position.openedAt, zone, true),
            [position.closedAt ? "Closed" : "As of"]: stamp(position.closedAt ?? position.asOf, zone, true),
            "Signed lots": position.signedLots, "Session": position.sessionLabel,
          }} />}
          {broker && <RawFields data={{ "Broker event": stamp(broker.at, zone, true) }} />}
          <RawFields data={data ?? position?.raw ?? position?.events?.at(-1)?.raw} />
        </div></CollapsibleSection>
        {kind === "positions" && props.news}
        {props.note}
        <CollapsibleSection scope={scope} id="related" title="Related records">
          {related.length > 0 ? <ul className="flex flex-wrap items-center gap-x-5 gap-y-2">{related.map((item) =>
            <li key={item.kind + item.id}><a className="ha-link break-all" href={relatedHref(item)}>{recordLabel(item.kind)} #{item.id}<ArrowRight size={14} aria-hidden="true" /></a></li>
          )}</ul> : <p className="text-sm text-muted">No related records have been confirmed for this account.</p>}
        </CollapsibleSection>
        </div>
      </>}
    </article>
  );
}
