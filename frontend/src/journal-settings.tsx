import { ArrowLeft, ArrowUpRight, ChevronLeft, ChevronRight, Info, Minus, Plus } from "lucide-react";
import { setTheme, useThemePreference } from "./theme";
import { displayZone, displayZonePreference, isZone, setDisplayZone, type DisplayZone } from "./displayZone";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { accountApi, accountUrl, ApiError, get, useResource, write, type Account } from "./api";
import { connectionStatus, type RouteProps } from "./shell";
import { Button } from "./components/atoms/Button";
import { Tooltip } from "./components/atoms/Tooltip";
import { Dropdown } from "./components/atoms/Dropdown";
import { Input } from "./components/atoms/Input";
import { Field, FieldGroup } from "./components/molecules/Field";
import { CollapsibleSection, useSectionOpen } from "./components/molecules/CollapsibleSection";
import { Combobox } from "./components/molecules/Combobox";
import { REPORTING_OFFSETS, timeZoneChoices, zoneFromValue, zoneValue } from "./timezoneOffsets";
import { Modal } from "./components/molecules/Modal";
import { Metric } from "./components/molecules/Metric";
import { SegmentedControl } from "./components/molecules/SegmentedControl";
import { FilterPanel } from "./components/molecules/FilterPanel";
import { SortTh, useTableSort } from "./components/molecules/SortHeader";

type Kind = "day" | "week" | "month" | "position";
type Entry = { markdown: string; mood: string; ruleAdherence: boolean | null; tags: string[]; rating: number | null };
type Note = { entryKind: Kind; entryKey: string; content: string | null; draft: string | null; revision: number; draftRevision: number; updatedAt: string | null };
type Shadow = { entry: Entry; revision: number; draftRevision: number };
const blank: Entry = { markdown: "", mood: "", ruleAdherence: null, tags: [], rating: null };
const tools = "flex flex-wrap items-center gap-3";
const noteModes = [{ value: "edit", label: "Edit" }, { value: "preview", label: "Preview" }];
const moods = [
  { value: "", label: "Choose mood" }, { value: "calm", label: "Calm" },
  { value: "focused", label: "Focused" }, { value: "neutral", label: "Neutral" },
  { value: "stressed", label: "Stressed" }, { value: "frustrated", label: "Frustrated" },
];
const ruleChoices = [
  { value: "", label: "Unrecorded" }, { value: "yes", label: "Yes" }, { value: "no", label: "No" },
];
const ratings = [{ value: "", label: "Unrated" }, ...[1, 2, 3, 4, 5].map(rating => ({ value: String(rating), label: String(rating) }))];
const section = "grid min-w-0 gap-(--space-item) border-t border-divider pt-(--space-item)";
const settingsBody = "grid min-w-0 gap-(--space-item) pb-(--space-section-half)";
const tableFrame = "overflow-x-auto";
const tableCell = "h-11 px-3 py-2 text-left text-xs align-middle";
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : "The local workspace did not respond.";

// Collapsed by default so each settings group is opened on demand.
function SettingsSection({ id, heading, info, children }: { id: string; heading: string; info?: string; children: React.ReactNode }) {
  const [open, setOpen] = useSectionOpen("settings", id);
  return <details className="group border-t border-divider" aria-labelledby={id} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-(--space-item) [&::-webkit-details-marker]:hidden">
      <span className="flex items-center gap-2"><h2 id={id} className="text-xl font-bold">{heading}</h2>{info && <Tooltip text={info} className="text-muted"><Info size={16} aria-label="More information" role="img" /></Tooltip>}</span>
      <Plus size={18} className="group-open:hidden" aria-hidden="true" /><Minus size={18} className="hidden group-open:block" aria-hidden="true" />
    </summary>
    {children}
  </details>;
}

// Jump to any month of any year, not just the neighbouring period.
function MonthPicker({ value, disabled, onPick }: { value: string; disabled: boolean; onPick: (year: string, month: string) => void }) {
  const [year, setYear] = useState(Number(value.slice(0, 4)));
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => setYear(Number(value.slice(0, 4))), [value]);
  const selected = Number(value.slice(5, 7));
  const months = Array.from({ length: 12 }, (_, index) => ({ n: index + 1, label: new Date(Date.UTC(2000, index, 1)).toLocaleString("en-US", { month: "short", timeZone: "UTC" }) }));
  return <details ref={menu} className="scope-menu scope-menu-end">
    <summary className="ha-button" aria-disabled={disabled} onClick={event => { if (disabled) event.preventDefault(); }}>Jump to month<Plus size={14} className="scope-plus" aria-hidden="true" /><Minus size={14} className="scope-minus" aria-hidden="true" /></summary>
    <div className="scope-popover grid w-64 gap-3" role="group" aria-label="Choose month and year">
      <div className="flex items-center justify-between gap-2">
        <Button variant="icon" aria-label="Previous year" disabled={year <= 1970} onClick={() => setYear(year - 1)}><ChevronLeft size={16} aria-hidden="true" /></Button>
        <strong className="text-sm tabular-nums">{year}</strong>
        <Button variant="icon" aria-label="Next year" disabled={year >= 2100} onClick={() => setYear(year + 1)}><ChevronRight size={16} aria-hidden="true" /></Button>
      </div>
      <div className="grid grid-cols-3 gap-1.5">{months.map(({ n, label }) => <Button key={n} variant={year === Number(value.slice(0, 4)) && n === selected ? "primary" : "secondary"} className="w-full px-0!" onClick={() => {
        if (menu.current) menu.current.open = false;
        onPick(String(year), String(n).padStart(2, "0"));
      }}>{label}</Button>)}</div>
    </div>
  </details>;
}

function Disclosure({ label }: { label: string }) {
  return <summary className="ha-button list-none">
    {label}
    <Plus className="scope-plus" size={14} aria-hidden="true" />
    <Minus className="scope-minus" size={14} aria-hidden="true" />
  </summary>;
}

function content(text: string | null): Entry {
  if (!text) return blank;
  try {
    const value = JSON.parse(text) as Partial<Entry> | null;
    if (value && typeof value.markdown === "string") return {
      markdown: value.markdown,
      mood: typeof value.mood === "string" ? value.mood : "",
      ruleAdherence: value.ruleAdherence === true || String(value.ruleAdherence) === "yes" ? true : value.ruleAdherence === false || String(value.ruleAdherence) === "no" ? false : null,
      tags: Array.isArray(value.tags) ? value.tags.filter(item => typeof item === "string") : [],
      rating: typeof value.rating === "number" ? value.rating : null,
    };
  } catch { /* Older plain text notes also load. */ }
  return { ...blank, markdown: text };
}

function shadowAt(key: string): Shadow | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null") as Shadow | null;
    return value?.entry && typeof value.entry.markdown === "string" ? value : null;
  } catch { return null; }
}

function replaceShadow(key: string, value: Shadow | null) {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch { /* Editing still works when the browser disables local storage. */ }
}

function MarkdownPreview({ text }: { text: string }) {
  if (!text.trim()) return <p className="text-muted">The note is empty.</p>;
  return <div className="grid min-h-36 content-start gap-2 rounded-[10px] border border-divider p-4 text-xs">{text.split("\n").map((line, index) => {
    if (/^#{1,6}\s/.test(line)) return <p key={index} className="font-semibold">{line.replace(/^#{1,6}\s+/, "")}</p>;
    if (/^[-*]\s/.test(line)) return <p key={index} className="pl-3">• {line.slice(2)}</p>;
    return <p key={index} className="whitespace-pre-wrap">{line || "\u00a0"}</p>;
  })}</div>;
}

function Editor({ path, saved, kind, onChange }: { path: string; saved: Note; kind: Kind; onChange?: () => void }) {
  const fieldId = useId();
  const shadowKey = "hercules-analytics:journal:" + path;
  const [local] = useState(() => shadowAt(shadowKey));
  const [base, setBase] = useState(saved);
  const [entry, setEntry] = useState(() => local?.entry ?? content(saved.draft ?? saved.content));
  const latestEntry = useRef(entry);
  const [baseRevision, setBaseRevision] = useState(() => local?.revision ?? saved.revision);
  const [baseDraft, setBaseDraft] = useState(() => local?.draftRevision ?? saved.draftRevision);
  const [notice, setNotice] = useState(local ? "Recovered unsaved device draft." : "");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(() => Boolean(local && (local.revision !== saved.revision || local.draftRevision !== saved.draftRevision)));
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [confirm, setConfirm] = useState<"discard" | "delete" | null>(null);
  const dirty = JSON.stringify(entry) !== JSON.stringify(content(base.draft ?? base.content));

  function edit(patch: Partial<Entry>) {
    const next = { ...entry, ...patch };
    latestEntry.current = next;
    setEntry(next);
    setNotice("");
    replaceShadow(shadowKey, { entry: next, revision: baseRevision, draftRevision: baseDraft });
  }

  async function apply(action: "save" | "draft" | "discard" | "delete") {
    setBusy(true);
    setError("");
    const current = latestEntry.current;
    try {
      const draft = action === "draft" || action === "discard";
      const result = await write<Note>("PUT", draft ? path + "/draft" : path, {
        content: action === "discard" || action === "delete" ? null : { ...current, ruleAdherence: current.ruleAdherence === null ? null : current.ruleAdherence ? "yes" : "no", tags: current.tags.map(tag => tag.trim()).filter(Boolean) },
        revision: baseRevision,
        draftRevision: baseDraft,
      });
      setBase(result);
      setBaseRevision(result.revision);
      setBaseDraft(result.draftRevision);
      if (latestEntry.current === current) {
        const next = content(result.draft ?? result.content);
        latestEntry.current = next;
        setEntry(next);
        replaceShadow(shadowKey, null);
      } else {
        replaceShadow(shadowKey, { entry: latestEntry.current, revision: result.revision, draftRevision: result.draftRevision });
      }
      setNotice({ save: "Note saved.", draft: "Draft saved.", discard: "Draft discarded.", delete: "Note cleared." }[action]);
      setConfirm(null);
      onChange?.();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) setConflict(true);
      setError(errorText(reason));
    } finally { setBusy(false); }
  }

  useEffect(() => {
    if (!dirty || busy || conflict || confirm || error) return;
    const timer = window.setTimeout(() => void apply("draft"), 1200);
    return () => window.clearTimeout(timer);
  }, [entry, busy, conflict, confirm, error, baseRevision, baseDraft]);

  async function reloadKeepDraft() {
    setBusy(true);
    setError("");
    try {
      const latest = await get<Note>(path);
      setBase(latest);
      setBaseRevision(latest.revision);
      setBaseDraft(latest.draftRevision);
      replaceShadow(shadowKey, { entry, revision: latest.revision, draftRevision: latest.draftRevision });
      setConflict(false);
      setNotice("Latest revision loaded. Your draft is still in the editor. Review it before saving.");
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }

  return <div className="grid gap-(--space-item)">
    {conflict && <div className="ha-notice ha-error" role="alert">
      <p>This note changed in another session. Your draft is preserved.</p>
      <Button type="button" variant="secondary" className="mt-(--space-tight)" disabled={busy} onClick={() => void reloadKeepDraft()}>Load latest revision and keep my draft</Button>
    </div>}
    <div className="grid gap-(--space-item) sm:grid-cols-2">
        {(kind !== "position" || entry.mood || entry.ruleAdherence !== null) && <>
          <Field label="Mood"><Dropdown label="Mood" className="w-full" value={entry.mood} options={moods} onValueChange={mood => edit({ mood })} /></Field>
          <Field label="Rule adherence"><Dropdown label="Rule adherence" className="w-full" value={entry.ruleAdherence === null ? "" : entry.ruleAdherence ? "yes" : "no"}
            options={ruleChoices} onValueChange={rule => edit({ ruleAdherence: rule === "" ? null : rule === "yes" })} /></Field>
        </>}
        {kind === "position" && <>
          <Field label="Trade rating"><Dropdown label="Trade rating" className="w-full" value={entry.rating === null ? "" : String(entry.rating)}
            options={ratings} onValueChange={rating => edit({ rating: rating ? Number(rating) : null })} /></Field>
          <Field label="Tags (comma separated)"><Input className="w-full" value={entry.tags.join(",")} placeholder="For example, breakout, London" maxLength={300} onChange={event => edit({ tags: event.target.value.split(",") })} /></Field>
        </>}
    </div>
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={preview ? undefined : fieldId} className="text-xs font-semibold text-muted">Markdown note</label>
        <SegmentedControl label="Note view" items={noteModes} value={preview ? "preview" : "edit"} onValueChange={mode => setPreview(mode === "preview")} />
      </div>
      {preview ? <MarkdownPreview text={entry.markdown} /> : <textarea id={fieldId} className="min-h-36 w-full resize-y rounded-[10px] border border-divider bg-transparent p-4 text-[14px] font-medium" maxLength={16000} value={entry.markdown} onChange={event => edit({ markdown: event.target.value })} placeholder="Write a note…" />}
    </div>
    {error && <p className="ha-error" role="alert">{error}</p>}
    <p className="text-sm text-muted" role="status">{notice || (dirty ? "Unsaved changes on this device." : base.draft ? "Saved draft" : base.updatedAt ? `Saved ${new Date(base.updatedAt).toLocaleString()}` : "No note saved yet.")}</p>
    {confirm ? <div className="ha-notice grid gap-2" role="group" aria-label="Confirm journal change">
      <p>{confirm === "delete" ? "Clear this note and its draft?" : "Discard this draft and keep the saved note?"}</p>
      <div className={tools}><Button type="button" disabled={busy || conflict} onClick={() => void apply(confirm)}>{confirm === "delete" ? "Clear note" : "Discard draft"}</Button><Button type="button" variant="secondary" onClick={() => setConfirm(null)}>Stay and keep editing</Button></div>
    </div> : <div className={tools}>
      <Button type="button" disabled={busy || conflict || (!dirty && !base.draft)} onClick={() => void apply("save")}>Save note</Button>
      <Button type="button" variant="secondary" disabled={busy || conflict || !dirty} onClick={() => void apply("draft")}>Save draft</Button>
      {(dirty || base.draft) && <Button type="button" variant="secondary" disabled={busy || conflict} onClick={() => setConfirm("discard")}>Discard draft</Button>}
      {base.content && <button type="button" className="ha-link text-danger!" disabled={busy || conflict} onClick={() => setConfirm("delete")}>Clear note</button>}
    </div>}
  </div>;
}

export function JournalEntry({ account, kind, entryKey, revision = 0, onChange }: { account: Account; kind: Kind; entryKey: string; revision?: number; onChange?: () => void }) {
  const key = kind === "position" || entryKey.includes("@") ? entryKey : `${entryKey}@${account.reportingZone}`;
  const path = accountApi(account.accountId, `notes/${kind}/${encodeURIComponent(key)}`);
  const note = useResource<Note>(entryKey ? path : null, revision);
  if (note.error) return <p className="ha-error" role="alert">{note.error}</p>;
  return note.data ? <Editor key={path} path={path} saved={note.data} kind={kind} onChange={onChange} /> : <p className="text-sm text-muted" role="status">Loading journal entry…</p>;
}

function today(zone: string) {
  return localDay(new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }));
}

function localDay(format: Intl.DateTimeFormat, date?: Date) {
  const parts = format.formatToParts(date);
  return ["year", "month", "day"].map(part => parts.find(item => item.type === part)?.value ?? "01").join("-");
}

function period(kind: "day" | "week" | "month", key: string) {
  let start: Date;
  let next: Date;
  if (kind === "week") {
    const [year, week] = key.split("-W").map(Number);
    start = new Date(Date.UTC(year, 0, 4));
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7) + (week - 1) * 7);
    next = new Date(start); next.setUTCDate(next.getUTCDate() + 7);
  } else {
    start = new Date(`${key}${kind === "month" ? "-01" : ""}T00:00:00Z`);
    next = new Date(start);
    if (kind === "month") next.setUTCMonth(next.getUTCMonth() + 1);
    else next.setUTCDate(next.getUTCDate() + 1);
  }
  if (!Number.isFinite(start.getTime())) return null;
  return [start.toISOString().slice(0, 10), next.toISOString().slice(0, 10)];
}

function weekOf(day: string) {
  const current = new Date(`${day}T00:00:00Z`);
  current.setUTCDate(current.getUTCDate() + 3 - ((current.getUTCDay() + 6) % 7));
  const year = current.getUTCFullYear();
  const week = Math.floor((current.valueOf() - Date.UTC(year, 0, 1)) / 604800000) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}

type Activity = { rows: { positionId?: string; symbol?: string; side?: string; closedAt?: string; netRealized?: string; period?: string; deals?: number; net?: string }[]; count: number; state: { status: string }; scope: { from: string; to: string } };
function TradeLog({ rows, entryKey, onOpen, noted, zone, currency }: {
  rows: Activity["rows"]; entryKey: string | undefined; onOpen: (id: string | undefined) => void; noted: Set<string>; zone: string; currency: string;
}) {
  const sorted = useTableSort(rows, {
    position: (row) => row.positionId ? Number(row.positionId) : null, symbol: (row) => row.symbol, side: (row) => row.side,
    closed: (row) => row.closedAt ? Date.parse(row.closedAt) : null, net: (row) => row.netRealized == null ? null : Number(row.netRealized),
    note: (row) => row.positionId && noted.has(row.positionId) ? 1 : 0,
  }, null, ["symbol", "side"]);
  const columns = [["position", "Position"], ["symbol", "Symbol"], ["side", "Side"], ["closed", `Closed (${zone})`], ["net", "Net P&L"], ["note", "Note"]];
  return <div className={tableFrame}><table className="w-full text-sm"><caption className="sr-only">Trade log</caption>
    <thead className="bg-inset text-muted"><tr>{columns.map(([key, label]) => <SortTh key={key} id={key} label={label} className={tableCell} sort={sorted.sort} onSort={sorted.onSort} />)}</tr></thead>
    <tbody>
      {sorted.rows.map(row => <tr className="border-t border-divider first:border-t-0" key={row.positionId ?? row.period}>
        <td className={tableCell}><Button variant="quiet" className="text-left font-semibold" aria-pressed={entryKey === row.positionId} onClick={() => onOpen(row.positionId)}>#{row.positionId}<ArrowUpRight size={13} aria-hidden="true" /></Button></td>
        <td className={tableCell}>{row.symbol ?? "—"}</td><td className={tableCell + " capitalize"}>{row.side ?? "—"}</td><td className={tableCell}>{row.closedAt ? new Date(row.closedAt).toLocaleString(undefined, { timeZone: zone }) : "—"}</td>
        <td className={tableCell + " tabular-nums"}>{row.netRealized == null ? "Unavailable" : money(row.netRealized, currency)}</td><td className={tableCell}>{row.positionId && noted.has(row.positionId) ? "Has note" : "No note"}</td>
      </tr>)}
    </tbody></table></div>;
}

type JournalSummary = { realizedNet: string | null; closedCount: number | null; winRate: string | null };
type WeekReport = {
  state: string;
  source: { completeForScope: boolean };
  closedCoverage: "available" | "partial";
  series: { at: string; net: string }[];
  breakdowns: { day: { key: string; closedCount: number }[] };
};
const tabs = [{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "position", label: "Trade Log" }] as const;
const tradeSides = [{ value: "", label: "All sides" }, { value: "long", label: "Long" }, { value: "short", label: "Short" }];
const noteFilters = [{ value: "", label: "All positions" }, { value: "with", label: "Has note" }, { value: "without", label: "No note" }];

function money(value: string, currency: string) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return value;
  if (/^[a-z]{3}$/i.test(currency)) return amount.toLocaleString(undefined, { style: "currency", currency, signDisplay: "exceptZero" });
  const formatted = amount.toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2, signDisplay: "exceptZero" });
  return `${formatted} ${currency}`;
}

function calendarLabel(key: string, options: Intl.DateTimeFormatOptions) {
  return new Date(`${key.length === 7 ? `${key}-01` : key}T00:00:00Z`).toLocaleDateString(undefined, { ...options, timeZone: "UTC" });
}

function monthWeeks(monday: string) {
  const thursday = new Date(monday + "T00:00:00Z");
  thursday.setUTCDate(thursday.getUTCDate() + 3);
  const month = thursday.getUTCMonth();
  const label = thursday.toLocaleDateString(undefined, { month: "long", timeZone: "UTC" });
  const first = new Date(thursday);
  first.setUTCDate(1);
  first.setUTCDate(1 + (11 - first.getUTCDay()) % 7);
  const weeks: { key: string; from: string; to: string; label: string }[] = [];
  const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  for (const date = first; date.getUTCMonth() === month; date.setUTCDate(date.getUTCDate() + 7)) {
    const start = new Date(date);
    const stop = new Date(date);
    start.setUTCDate(start.getUTCDate() - 3);
    stop.setUTCDate(stop.getUTCDate() + 4);
    const sunday = new Date(stop);
    sunday.setUTCDate(sunday.getUTCDate() - 1);
    weeks.push({
      key: weekOf(date.toISOString().slice(0, 10)),
      from: start.toISOString().slice(0, 10),
      to: stop.toISOString().slice(0, 10),
      label: dateFormat.formatRange(start, sunday),
    });
  }
  return { label, weeks };
}

// Tiles are narrow: whole dollars below 1,000 and +$1.1K above, so amounts are never cut off. The full value is in the tooltip.
function tileMoney(value: string, currency: string) {
  const amount = Number(value);
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, notation: Math.abs(amount) >= 1000 ? "compact" : "standard", maximumFractionDigits: Math.abs(amount) >= 1000 ? 1 : 0, signDisplay: "exceptZero" }).format(amount);
  } catch { return money(value, currency); }
}

function sumNet(amounts: string[]) {
  const parts = amounts.map(amount => amount.split("."));
  const digits = parts.reduce((max, [, fraction]) => Math.max(max, fraction?.length ?? 0), 0);
  const total = parts.reduce((sum, [whole, fraction]) => sum + BigInt(whole + (fraction ?? "").padEnd(digits, "0")), 0n);
  if (!digits) return String(total);
  const magnitude = (total < 0n ? -total : total).toString().padStart(digits + 1, "0");
  return `${total < 0n ? "-" : ""}${magnitude.slice(0, -digits)}.${magnitude.slice(-digits)}`;
}

function WeekSummaries({ monday, selected, account, revision, select }: {
  monday: string; selected: string; account: Account; revision: number; select: (week: string) => void;
}) {
  const { label, weeks } = monthWeeks(monday);
  const options = weeks.map(week => ({ value: week.key, label: `Week ${Number(week.key.slice(-2))} · ${week.label}` }));
  const query = new URLSearchParams({ from: weeks[0].from, to: weeks[weeks.length - 1].to, tz: account.reportingZone });
  const report = useResource<WeekReport>(accountApi(account.accountId, "overview", query), revision);
  const result = report.data;
  const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: account.reportingZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const amounts = new Map<string, string[]>();
  const closed = new Map<string, number>();
  for (const point of result?.series ?? []) {
    const week = weekOf(localDay(dayFormat, new Date(point.at)));
    const values = amounts.get(week) ?? [];
    values.push(point.net);
    amounts.set(week, values);
  }
  for (const day of result?.breakdowns.day ?? []) {
    const week = weekOf(day.key);
    closed.set(week, (closed.get(week) ?? 0) + day.closedCount);
  }
  return <CollapsibleSection scope="journal-week" id="week-summaries" title={`${label} weeks`} className="min-w-0 border-t border-divider pt-(--space-item)">
    <div className="grid min-w-0 gap-(--space-item)">
    <Field label="Select week">
      <Dropdown label="Select week" className="w-full" value={selected} options={options} onValueChange={select} />
    </Field>
    {report.error && <p className="ha-error text-xs" role="alert">{report.error}</p>}
    {report.loading && !result && <p className="text-xs text-muted" role="status">Loading week summaries…</p>}
    {result && <>
      <div className={tableFrame}><table className="w-full">
        <caption className="sr-only">Week summaries</caption>
        <thead className="bg-inset text-muted"><tr>{["ISO week", "Dates", "Net P&L", "Closed positions"].map(heading =>
          <th className={tableCell} key={heading} scope="col">{heading}</th>
        )}</tr></thead>
        <tbody className="divide-y divide-divider">{weeks.map(week => {
          const values = amounts.get(week.key);
          const net = values ? sumNet(values) : result.source.completeForScope ? "0" : null;
          const count = closed.get(week.key) ?? (result.closedCoverage === "available" ? 0 : null);
          return <tr key={week.key}>
            <th scope="row" className={tableCell}>{week.key}</th>
            <td className={tableCell + " whitespace-nowrap"}>{week.label}</td>
            <td className={tableCell + " tabular-nums"}>{net === null ? "—" : money(net, account.currency)}</td>
            <td className={tableCell + " tabular-nums"}>{count ?? "—"}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {(!result.source.completeForScope || result.closedCoverage !== "available" || result.state === "stale") &&
        <p className="text-xs text-muted">Showing recorded activity. Some history may be unavailable.</p>}
    </>}
    </div>
  </CollapsibleSection>;
}

function Calendar({ selected, bounds, kind, rows, notes, currency, zone, select }: {
  selected: string; bounds: string[]; kind: Exclude<Kind, "position">; rows: Activity["rows"]; notes: Note[]; currency: string; zone: string; select: (key: string) => void;
}) {
  const first = new Date(bounds[0] + "T00:00:00Z");
  const end = new Date(bounds[1] + "T00:00:00Z");
  const byDay = new Map(rows.map(row => [row.period, row.net]));
  const noted = new Set(notes.filter(note => note.entryKind === (kind === "week" ? "day" : kind) && (note.content || note.draft)).map(note => note.entryKey));
  const dates = Array.from({ length: kind === "month" ? 12 : Math.round((end.valueOf() - first.valueOf()) / 86400000) }, (_, index) => {
    const date = kind === "month" ? new Date(Date.UTC(first.getUTCFullYear(), index, 1)) : new Date(first.valueOf() + index * 86400000);
    const key = date.toISOString().slice(0, kind === "month" ? 7 : 10);
    return { key, label: kind === "month" ? calendarLabel(key, { month: "long" }) : kind === "week" ? calendarLabel(key, { weekday: "short", day: "numeric" }) : date.getUTCDate() };
  });
  const columns = kind === "week" ? "min-w-0 grid-cols-[repeat(7,minmax(max-content,1fr))] gap-[5px] overflow-x-auto"
    : kind === "month" ? "grid-cols-2 gap-2" : "grid-cols-7 gap-[5px]";
  return <div role="group" aria-label={`${kind} calendar`} tabIndex={kind === "week" ? 0 : undefined} className={`grid ${columns}`}>
    {kind === "day" && ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => <span key={day} className="p-1.5 text-xs text-muted">{day}</span>)}
    {kind === "day" && Array.from({ length: (first.getUTCDay() + 6) % 7 }, (_, index) => <span key={`blank-${index}`} aria-hidden="true" />)}
    {dates.map(({ label, key }) => {
      const net = byDay.get(key);
      const hasNote = noted.has(`${key}@${zone}`);
      const tone = net === undefined || Number(net) === 0 ? "bg-inset" : Number(net) > 0 ? "bg-accent/10 text-accent" : "bg-danger/10 text-danger";
      const styles = `grid min-h-[88px] min-w-0 content-between justify-items-start gap-1 rounded-lg border text-left text-xs ${kind === "week" ? "px-3 py-[18px]" : "p-[18px]"} ${key === selected ? "border-accent" : "border-transparent"} ${tone}`;
      const values = <><span className={`flex items-center gap-1 font-semibold${kind === "week" ? " whitespace-nowrap" : ""}`}>{label}{hasNote && <span aria-hidden="true" className="h-1 w-1 shrink-0 rounded-full bg-accent" />}</span>{net !== undefined && <span title={money(net, currency)} className={kind === "week" ? "whitespace-nowrap tabular-nums" : "max-w-full truncate tabular-nums"}>{tileMoney(net, currency)}</span>}</>;
      return kind === "week" ? <div key={key} className={styles}>{values}</div> : <button type="button" key={key} aria-pressed={key === selected} aria-label={`${key}${net === undefined ? "" : `, net ${net} ${currency}`}${hasNote ? ", has note" : ""}`} className={styles} onClick={() => select(key)}>{values}</button>;
    })}
  </div>;
}

export function Journal(props: RouteProps) {
  const { account, search, revision } = props;
  const reportingZone = displayZone(account);
  const kind = tabs.find(tab => tab.value === search.get("journalTab"))?.value ?? "day";
  const day = today(account.reportingZone);
  const initial = kind === "day" ? day : kind === "week" ? weekOf(day) : kind === "month" ? day.slice(0, 7) : "";
  const key = search.get("entry") ?? initial;
  const [q, setQ] = useState("");
  const [side, setSide] = useState("");
  const [noteFilter, setNoteFilter] = useState("");
  const [noteRevision, setNoteRevision] = useState(0);
  const scope = new URLSearchParams(search);
  scope.delete("journalTab");
  scope.delete("entry");
  const bounds = kind === "position" ? null : period(kind, key);
  const year = Number(key.slice(0, 4));
  const calendarBounds = kind === "day" ? period("month", key.slice(0, 7)) : kind === "month" && bounds ? [key.slice(0, 4) + "-01-01", String(year + 1).padStart(4, "0") + "-01-01"] : bounds;
  const calendar = useResource<Activity>(calendarBounds && kind !== "week" ? accountApi(account.accountId, "activity", new URLSearchParams({ from: calendarBounds[0], to: calendarBounds[1], tz: account.reportingZone, tab: kind === "month" ? "monthly" : "daily", limit: "32" })) : null, revision);
  if (bounds) { scope.set("from", bounds[0]); scope.set("to", bounds[1]); }
  const activityTab = kind === "position" ? "closed" : kind === "month" ? "monthly" : "daily";
  scope.set("tab", activityTab);
  scope.set("tz", kind === "position" ? reportingZone : account.reportingZone);
  scope.set("limit", "250");
  if (kind === "position" && q.trim()) scope.set("q", q.trim());
  if (kind === "position" && side) scope.set("side", side);
  const activity = useResource<Activity>(accountApi(account.accountId, "activity", scope), revision);
  const activityWindow = activity.data?.scope;
  const activityLink = activityWindow ? new URLSearchParams({ from: activityWindow.from, to: activityWindow.to, tab: activityTab }) : null;
  const summaryQuery = bounds ? new URLSearchParams({ from: bounds[0], to: bounds[1], tz: account.reportingZone }) : null;
  const summary = useResource<JournalSummary>(summaryQuery ? accountApi(account.accountId, "overview", summaryQuery) : null, revision);
  const notes = useResource<{ notes: Note[] }>(accountApi(account.accountId, "notes"), revision + noteRevision);
  const noted = new Set(notes.data?.notes.filter(note => note.entryKind === "position" && (note.content || note.draft)).map(note => note.entryKey));
  const rows = activity.data?.rows.filter(row => !noteFilter || kind !== "position" || noted.has(row.positionId ?? "") === (noteFilter === "with")) ?? [];
  const entryKey = key || (kind === "position" ? rows[0]?.positionId : undefined);
  const positionOptions = kind === "position" ? rows.flatMap(row => row.positionId ? [
    { value: row.positionId, label: `#${row.positionId} · ${row.symbol ?? "Unavailable"}` },
  ] : []) : [];
  if (kind === "position" && entryKey && !positionOptions.some(option => option.value === entryKey)) {
    positionOptions.unshift({ value: entryKey, label: `#${entryKey}` });
  }
  function change(nextKind: Kind, entry?: string) {
    const out = new URLSearchParams(search);
    out.set("journalTab", nextKind);
    if (entry) out.set("entry", entry); else out.delete("entry");
    props.navigate(accountUrl(account.accountId, "journal", out));
  }
  function move(direction: number) {
    if (kind === "position" || !calendarBounds) return;
    const date = new Date(calendarBounds[0] + "T00:00:00Z");
    if (kind === "week") date.setUTCDate(date.getUTCDate() + direction * 7);
    if (kind === "day") date.setUTCMonth(date.getUTCMonth() + direction);
    if (kind === "month") date.setUTCFullYear(date.getUTCFullYear() + direction, Number(key.slice(5, 7)) - 1, 1);
    const next = date.toISOString().slice(0, 10);
    change(kind, kind === "week" ? weekOf(next) : kind === "month" ? next.slice(0, 7) : next);
  }
  const dateLabel = bounds ? calendarLabel(bounds[0], { month: "short", day: "numeric" }) : "";
  const periodLabel = !bounds ? "Invalid period" : kind === "day" ? calendarLabel(key, { dateStyle: "full" }) : kind === "month" ? calendarLabel(key, { month: "long", year: "numeric" }) : `Week ${Number(key.slice(-2))} · ${dateLabel}`;
  const calendarHeading = kind === "day" && calendarBounds ? calendarLabel(calendarBounds[0], { month: "long", year: "numeric" }) : kind === "month" ? String(year) : periodLabel;
  const cadence = kind === "day" ? "month" : kind === "month" ? "year" : "week";
  const filterCount = Number(Boolean(q.trim())) + Number(Boolean(side)) + Number(Boolean(noteFilter));
  function clearFilters() {
    setQ("");
    setSide("");
    setNoteFilter("");
  }
  const net = summary.data?.realizedNet;
  const winRate = summary.data?.winRate;
  return <section className="grid min-w-0 gap-(--space-item)">
    <header className="mb-[calc(var(--space-page)-var(--space-item))]"><h1 className="text-[32px] font-bold leading-tight">Journal</h1></header>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <SegmentedControl label="Journal views" items={tabs} value={kind} onValueChange={change} />
      {kind === "position" && <FilterPanel label={filterCount ? `Filters · ${filterCount}` : "Filters"}>{(close) => <>
        <Field label="Search trades"><Input value={q} onChange={event => setQ(event.target.value)} placeholder="Symbol or position ID" /></Field>
        <Field label="Side"><Dropdown label="Side" value={side} options={tradeSides} onValueChange={setSide} /></Field>
        <Field label="Notes"><Dropdown label="Notes" value={noteFilter} options={noteFilters} onValueChange={setNoteFilter} /></Field>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-4">
              <Button variant="quiet" disabled={!filterCount} onClick={clearFilters}>Clear filters</Button>
              <Button onClick={close}>Done</Button>
            </div>
      </>}</FilterPanel>}
    </div>
    <div className={kind === "position" ? "grid min-w-0" : "grid min-w-0 items-start gap-(--space-section-half) lg:grid-cols-2"}>
    {kind !== "position" && <section className="grid min-w-0 gap-(--space-item)" aria-label={`Browse journal by ${kind}`}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">{calendarHeading}</h2>
        <div className="flex items-center gap-2">
          <Button variant="icon" aria-label={`Previous ${cadence}`} disabled={!calendarBounds} onClick={() => move(-1)}><ChevronLeft size={17} aria-hidden="true" /></Button>
          <MonthPicker value={key.slice(0, 7)} disabled={!calendarBounds} onPick={(y, m) => change(kind, kind === "month" ? `${y}-${m}` : kind === "week" ? weekOf(`${y}-${m}-01`) : `${y}-${m}-01`)} />
          <Button variant="icon" aria-label={`Next ${cadence}`} disabled={!calendarBounds} onClick={() => move(1)}><ChevronRight size={17} aria-hidden="true" /></Button>
        </div>
      </header>
      {calendarBounds && <Calendar selected={key} bounds={calendarBounds} kind={kind} currency={account.currency} zone={account.reportingZone} rows={(kind === "week" ? activity : calendar).data?.rows ?? []} notes={notes.data?.notes ?? []} select={value => change(kind, value)} />}
      {calendar.error && <p className="ha-error" role="alert">{calendar.error}</p>}
      {kind === "week" && bounds && <WeekSummaries monday={bounds[0]} selected={key} account={account} revision={revision} select={week => change(kind, week)} />}
    </section>}
    <section className={kind === "position" ? "grid min-w-0 gap-(--space-item)" : "grid min-w-0 gap-(--space-item) border-t border-divider pt-(--space-item) lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8"} aria-label={kind === "position" ? "Trade log activity" : "Selected period and journal note"}>
      {kind === "position" ? null : <header className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-xl font-bold">{periodLabel}</h2>
        {activityLink && <a className="ha-link" href={accountUrl(account.accountId, "activity", activityLink)}>{kind === "day" ? "Open day detail" : "Open Trading Activity"}<ArrowUpRight size={13} aria-hidden="true" /></a>}
      </header>}
      {activity.error && <p className="ha-error" role="alert">{activity.error}</p>}
      {activity.loading && !activity.data && <p className="text-muted" role="status">Loading activity…</p>}
      {activity.data && !rows.length && (kind === "position" ?
        <div className="grid gap-2 border-t border-divider py-8" role="status">
          <h2 className="text-xl font-bold">{activity.data.state.status === "available" ? "No positions match these filters" : "Position history unavailable"}</h2>
          {!!filterCount && <Button variant="quiet" onClick={clearFilters}>Clear filters</Button>}
        </div> : <p className="rounded-lg bg-inset p-4 text-xs text-muted" role="status">{activity.data.state.status === "available" ? `No activity recorded for this ${kind}.` : "Activity evidence is unavailable for this period."}</p>)}
      {activity.data && !!rows.length && activity.data.state.status !== "available" && <p className="text-xs text-muted" role="status">Showing recorded activity. Some history may be unavailable.</p>}
      {kind !== "position" && !!rows.length && summary.data && <dl className="grid grid-cols-2 gap-(--space-item)">
        <Metric className="bg-transparent! p-0!" label="Net P&L" value={net != null ? money(net, account.currency) : "Unavailable"} tone={Number(net) < 0 ? "negative" : Number(net) > 0 ? "positive" : "neutral"} />
        {winRate != null && <Metric className="bg-transparent! p-0!" label="Win rate" value={Number(winRate).toLocaleString(undefined, { style: "percent", maximumFractionDigits: 1 })} />}
        {summary.data.closedCount != null && <Metric className="bg-transparent! p-0!" label="Closed positions" value={summary.data.closedCount} />}
      </dl>}
      {kind === "position" && !!rows.length && <TradeLog rows={rows} entryKey={entryKey} onOpen={(id) => change("position", id)} noted={noted} zone={reportingZone} currency={account.currency} />}
      {entryKey && <div className={kind === "position" ? section : "grid min-w-0"}>
        {kind === "position" && <header className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="sr-only">Position #{entryKey} note</h2>
          <Dropdown label="Position note" variant="heading" value={entryKey} options={positionOptions} onValueChange={value => change("position", value)} />
          <a className="ha-link" href={accountUrl(account.accountId, "positions", undefined, entryKey)}>Open position<ArrowUpRight size={13} aria-hidden="true" /></a>
        </header>}
        <JournalEntry account={account} kind={kind} entryKey={entryKey} revision={revision} onChange={() => setNoteRevision(value => value + 1)} />
      </div>}
    </section>
    </div>
  </section>;
}

type Preferences = {
  theme: "system" | "light" | "dark";
  refreshSeconds: number;
  accountType: "unknown" | "demo" | "live";
};
type DisplayPreferences = Pick<Preferences, "theme" | "refreshSeconds">;
type SettingsData = { account: Account; preferences: Preferences; revision: number };
type Session = { id?: string; name: string; timezone: string; start: string; end: string };
type SessionsData = { sessions: Session[]; revision: number };

function Profile({ props, onDeleted }: { props: RouteProps; onDeleted: () => void }) {
  const { account } = props;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    setBusy(true); setError("");
    try {
      await write("DELETE", `/api/accounts/${encodeURIComponent(account.accountId)}`, {});
      onDeleted();
    } catch (reason) { setError(errorText(reason)); setBusy(false); }
  }
  const connected = Boolean(account.terminalPath);
  return <section className="grid gap-(--space-item)" aria-labelledby="settings-profile">
    <header className="pr-10">
      <div className="grid gap-(--space-title-caption)">
        <h3 id="settings-profile" className="text-2xl font-bold leading-tight">{account.label}</h3>
        <span className={`status-chip w-fit ${connected ? "status-good" : ""}`}><span className="status-dot" aria-hidden="true" />{connectionStatus(account, props.dealSource, props.fixture)}</span>
      </div>
    </header>
    {!confirmDelete && (account.terminalPath
      ? <div className="grid gap-1.5"><span className="text-xs font-semibold text-muted">MT5 terminal</span><p className="break-all rounded-lg bg-inset px-3 py-2.5 text-sm">{account.terminalPath}</p></div>
      : !props.fixture && <p className="max-w-[44ch] text-base">Connect a read-only MT5 terminal to import this account's trading history.</p>)}
    {!confirmDelete && !props.fixture && <div className="flex flex-wrap items-center justify-between gap-3">
      <Button variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete account</Button>
      <Button variant="primary" disabled={busy} onClick={() => props.openOnboarding(account)}>{account.terminalPath ? "Edit connection" : "Connect terminal"}</Button>
    </div>}
    {confirmDelete && <div className="grid gap-(--space-item)" role="group" aria-label="Confirm delete">
      <p className="text-base">Delete {account.label}? Its imported history, journal notes and saved password are removed from this computer. This can't be undone.</p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>Cancel</Button>
        <Button type="button" variant="primary" className="bg-[#c81e4a]! text-white!" disabled={busy} onClick={() => void remove()}>{busy ? "Deleting…" : "Delete account"}</Button>
      </div>
    </div>}
    {error && <p role="alert" className="ha-error">{error}</p>}
  </section>;
}

function PreferencesForm({ initial, accountId, onSaved }: { initial: SettingsData; accountId: string; onSaved: () => void }) {
  const [revision, setRevision] = useState(initial.revision);
  const activeTheme = useThemePreference();
  const [value, setValue] = useState<DisplayPreferences>({ refreshSeconds: initial.preferences.refreshSeconds, theme: activeTheme });
  useEffect(() => setValue((current) => ({ ...current, theme: activeTheme })), [activeTheme]);
  const [zone, setZone] = useState<DisplayZone>(displayZonePreference);
  const myValue = zoneValue(zone.zone);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  function edit(patch: Partial<DisplayPreferences>) { setValue({ ...value, ...patch }); setSaved(false); }
  async function save(event: FormEvent) {
    event.preventDefault(); setError(""); setSaved(false);
    if (zone.mode === "user" && !isZone(zone.zone.trim())) { setError("Choose a valid time zone."); return; }
    setBusy(true);
    try {
      const data = await write<SettingsData>("PATCH", accountApi(accountId, "settings"), { revision, ...value });
      setRevision(data.revision);
      setValue({ refreshSeconds: data.preferences.refreshSeconds, theme: data.preferences.theme });
      setTheme(data.preferences.theme);
      setDisplayZone({ ...zone, zone: zone.zone.trim() });
      setSaved(true); onSaved();
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }
  const intervals = [...new Set([0, 15, 30, 60, 120, 300, 600, 1800, 3600, value.refreshSeconds])].sort((a, b) => a - b).map(seconds => ({
    value: String(seconds),
    label: seconds === 0 ? "Off" : seconds < 60 ? `Every ${seconds} seconds` : `Every ${seconds / 60} min`,
  }));
  return <SettingsSection id="settings-preferences" heading="Preferences"><form className={settingsBody} onSubmit={event => void save(event)} aria-labelledby="settings-preferences">
    <div className="grid gap-(--space-item) sm:grid-cols-2">
      <Field label="Automatic refresh"><Dropdown label="Automatic refresh" className="w-full" value={String(value.refreshSeconds)}
        options={intervals} onValueChange={interval => edit({ refreshSeconds: Number(interval) })} /></Field>
      <Field label="Display theme"><Dropdown label="Display theme" className="w-full" value={value.theme}
        options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]}
        onValueChange={theme => edit({ theme: theme as Preferences["theme"] })} /></Field>
      <Field label="Reporting time zone" info="Applies to all accounts. Broker time uses each account’s broker clock. Journal calendar dates stay in their saved time zone."><Dropdown label="Reporting time zone" className="w-full" value={zone.mode}
        options={[{ value: "broker", label: "Broker time" }, { value: "user", label: "My time zone" }]}
        onValueChange={mode => { setZone({ ...zone, mode: mode as DisplayZone["mode"] }); setSaved(false); }} /></Field>
      {zone.mode === "user" && <FieldGroup label="My time zone">
        <Combobox label="My time zone" options={timeZoneChoices(REPORTING_OFFSETS, myValue)} value={myValue} placeholder="Search UTC offsets or regions"
          onValueChange={value => { setZone({ ...zone, zone: zoneFromValue(value) ?? zone.zone }); setSaved(false); }} />
      </FieldGroup>}
    </div>
    <div className={tools}><Button type="submit" disabled={busy}>Save preferences</Button>{saved && <span role="status" className="text-sm text-muted">Preferences saved.</span>}</div>
    {error && <p role="alert" className="ha-error">{error}</p>}
  </form></SettingsSection>;
}

function SessionsForm({ data, account }: { data: SessionsData; account: Account }) {
  const [revision, setRevision] = useState(data.revision);
  const [sessions, setSessions] = useState(data.sessions);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  function edit(index: number, field: keyof Session, value: string) {
    setSessions(sessions.map((session, row) => row === index ? { ...session, [field]: value } : session));
    setSaved(false);
  }
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setSaved(false);
    try {
      const result = await write<SessionsData>("PUT", accountApi(account.accountId, "sessions"), { revision, sessions });
      setRevision(result.revision); setSessions(result.sessions); setEditing(null); setSaved(true);
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }
  function addSession() {
    setEditing(sessions.length);
    setSessions([...sessions, { name: "", timezone: account.reportingZone, start: "09:00", end: "17:00" }]);
    setSaved(false);
  }
  const edited = editing === null ? undefined : sessions[editing];
  return <SettingsSection id="settings-sessions" heading="Trading sessions" info="A trade belongs to the session of its first fill. In an overlap, the later start wins."><form className={settingsBody} onSubmit={event => void save(event)} aria-labelledby="settings-sessions">
    {!sessions.length && <p className="text-sm text-muted">No sessions configured. Trades outside configured hours appear under Outside session.</p>}
    {!!sessions.length && <div className={tableFrame}><table className="w-full text-sm">
      <thead className="bg-inset text-muted"><tr>{["Session", "Start", "End", "Time zone", "Actions"].map(label => <th key={label} scope="col" className={tableCell}>{label}</th>)}</tr></thead>
      <tbody className="divide-y divide-divider">{sessions.map((session, index) => <tr key={session.id ?? `new-${index}`}><td className={tableCell + " font-semibold"}>{session.name || "New session"}</td><td className={tableCell}>{session.start}</td><td className={tableCell}>{session.end}</td><td className={tableCell}>{session.timezone}</td><td className={tableCell}><Button variant="quiet" aria-label={`Edit ${session.name || "new session"}`} aria-expanded={editing === index} onClick={() => setEditing(editing === index ? null : index)}>Edit<ArrowUpRight size={13} aria-hidden="true" /></Button></td></tr>)}</tbody>
    </table></div>}
    {edited && editing !== null && <fieldset className="grid gap-(--space-item) rounded-lg bg-inset p-4">
      <legend className="px-1 text-sm font-semibold">{edited.name ? `Edit ${edited.name} session` : "Add session"}</legend>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Session name"><Input className="w-full" required maxLength={100} value={edited.name} placeholder="For example, London" onChange={event => edit(editing, "name", event.target.value)} /></Field>
        <Field label="Time zone"><Input className="w-full" required maxLength={100} value={edited.timezone} placeholder="Europe/London" onChange={event => edit(editing, "timezone", event.target.value)} /></Field>
        <Field label="Start time"><Input type="time" className="w-full" required value={edited.start} placeholder="Select start time" onChange={event => edit(editing, "start", event.target.value)} /></Field>
        <Field label="End time"><Input type="time" className="w-full" required value={edited.end} placeholder="Select end time" onChange={event => edit(editing, "end", event.target.value)} /></Field>
      </div>
      <button type="button" className="justify-self-start text-sm font-medium text-danger" onClick={() => { setSessions(sessions.filter((_, row) => row !== editing)); setEditing(null); setSaved(false); }}>Remove session</button>
    </fieldset>}
    <div className={tools}>
      <Button type="button" variant="secondary" disabled={busy || sessions.length >= 32 || sessions.some(session => !session.name.trim())} onClick={addSession}><Plus size={16} aria-hidden="true" />Add session</Button>
      <Button type="submit" disabled={busy || sessions.some(session => !session.name.trim() || !session.timezone.trim() || !session.start || !session.end)}>Save sessions</Button>
      {saved && <span role="status" className="text-sm text-muted">Sessions saved.</span>}
    </div>
    {error && <p role="alert" className="ha-error">{error}</p>}
  </form></SettingsSection>;
}

export function Settings(props: RouteProps) {
  const { account, revision } = props;
  const [editAccount, setEditAccount] = useState<string | null>(null);
  const settings = useResource<SettingsData>(accountApi(account.accountId, "settings"), revision);
  const sessions = useResource<SessionsData>(accountApi(account.accountId, "sessions"), revision);
  return <section className="grid min-w-0">
    <header className="grid gap-(--space-title-caption) pb-[calc(var(--space-page)-var(--space-item))]"><a className="ha-link w-fit" href={accountUrl(account.accountId, "overview", props.search)}><ArrowLeft size={14} aria-hidden="true" />Account overview</a><h1 className="text-[32px] font-bold leading-tight">Settings</h1></header>
    <SettingsSection id="settings-account" heading="Accounts"><div className={settingsBody}>
      <div className={tableFrame}><table className="w-full text-sm">
        <caption className="sr-only">Trading accounts</caption>
        <thead className="bg-inset text-muted"><tr>{["Nickname", "Server", "Connection", "Actions"].map(label => <th key={label} scope="col" className={tableCell}>{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-divider">{props.accounts.map(row => <tr key={row.accountId}>
          <td className={tableCell + " font-semibold"}>{row.label}</td><td className={tableCell}>{row.server}</td><td className={tableCell}>{connectionStatus(row, row.accountId === account.accountId ? props.dealSource : undefined, props.fixture)}</td>
          <td className={tableCell}><Button variant="quiet" aria-label={`Manage ${row.label} connection`} aria-expanded={row.accountId === editAccount} onClick={() => { setEditAccount(row.accountId === editAccount ? null : row.accountId); if (row.accountId !== account.accountId) props.navigate(accountUrl(row.accountId, "settings")); }}>Manage connection<ArrowUpRight size={13} aria-hidden="true" /></Button></td>
        </tr>)}</tbody>
      </table></div>
      <div><Button type="button" variant="secondary" disabled={props.fixture} title={props.fixture ? "Live accounts cannot be added in the fixture workspace." : undefined} onClick={() => props.openOnboarding()}><Plus size={16} aria-hidden="true" />Add account</Button></div>
    </div></SettingsSection>
    {editAccount === account.accountId && <Modal size="sm" label={`${account.label} connection`} onClose={() => setEditAccount(null)}>
      <div className="p-8"><Profile key={account.accountId} props={{ ...props, openOnboarding: initial => { setEditAccount(null); props.openOnboarding(initial); } }} onDeleted={() => {
        const next = props.accounts.find(row => row.accountId !== account.accountId);
        setEditAccount(null); props.reloadAccounts();
        props.navigate(next ? accountUrl(next.accountId, "settings") : "/");
      }} /></div>
    </Modal>}
    {settings.error && <p className="ha-error" role="alert">{settings.error}</p>}
    {settings.loading && !settings.data && <p className="text-muted" role="status">Loading settings…</p>}
    {settings.data && <PreferencesForm key={`preferences-${account.accountId}`} initial={settings.data} accountId={account.accountId} onSaved={props.reloadAccounts} />}
    {sessions.error && <p className="ha-error" role="alert">{sessions.error}</p>}
    {sessions.data && <SessionsForm key={`sessions-${account.accountId}`} data={sessions.data} account={account} />}
    {"herculesDesktop" in window ? <SettingsSection id="settings-updates" heading="Updates"><div className={settingsBody}>
      <p className="text-xs text-muted">New versions download on their own and install when you close the app.</p>
      {/* The desktop app catches this address and checks; the page itself has no native access. */}
      <div><Button type="button" variant="secondary" onClick={() => window.location.assign("/__desktop/check-updates")}>Check for updates</Button></div>
    </div></SettingsSection> : <SettingsSection id="settings-advanced" heading="Advanced"><div className={settingsBody}>
      <Field label="Current local port" className="w-full sm:w-1/2"><Input value={window.location.port || "80"} readOnly /></Field>
      <p className="text-xs text-muted">Restart the launcher with a different port to change it.</p>
      <code className="w-fit rounded bg-inset px-2 py-1 text-sm">uv run --locked python -m hercules_analytics --port 8765</code>
    </div></SettingsSection>}
  </section>;
}
