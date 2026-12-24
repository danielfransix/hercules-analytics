import type { ComboboxOption } from "./components/molecules/Combobox";
import type { Account } from "./api";

const hour = 3600;
// Offsets brokers and users actually run on: every whole hour plus the real half and quarter-hour zones.
const fractions = [-9.5, -3.5, 3.5, 4.5, 5.5, 5.75, 6.5, 8.75, 9.5, 10.5, 12.75].map((h) => h * hour);
export const OFFSETS = [...Array.from({ length: 27 }, (_, index) => (index - 12) * hour), ...fractions].sort((a, b) => a - b);

// Fixed-offset IANA zones without daylight saving, for the offsets that are not whole hours.
const fractionalZones: Record<number, string> = {
  [-9.5 * hour]: "Pacific/Marquesas", [3.5 * hour]: "Asia/Tehran", [4.5 * hour]: "Asia/Kabul",
  [5.5 * hour]: "Asia/Kolkata", [5.75 * hour]: "Asia/Kathmandu", [6.5 * hour]: "Asia/Yangon", [8.75 * hour]: "Australia/Eucla", [9.5 * hour]: "Australia/Darwin",
};

export function offsetLabel(seconds: number) {
  if (seconds === 0) return "UTC";
  const abs = Math.abs(seconds);
  return `UTC${seconds < 0 ? "-" : "+"}${String(Math.floor(abs / hour)).padStart(2, "0")}:${String((abs % hour) / 60).padStart(2, "0")}`;
}

/** IANA zone with this fixed offset all year, or null when none exists (the offset can still be used for a broker clock). */
export function zoneForOffset(seconds: number): string | null {
  if (seconds === 0) return "UTC";
  if (seconds >= -12 * hour && seconds <= 14 * hour && seconds % hour === 0) {
    return `Etc/GMT${seconds > 0 ? "-" : "+"}${Math.abs(seconds) / hour}`;
  }
  return fractionalZones[seconds] ?? null;
}

export function brokerReportZone(policy: Account["clockPolicy"]) {
  if (policy.basis === "UTC") return "UTC";
  // shortcut: unusual fixed offsets fall back to UTC, until reports accept non-IANA offset zones.
  return policy.timezone === "UTC" ? zoneForOffset(policy.wall_shift_seconds) ?? "UTC" : policy.timezone;
}

/** Offset of an IANA zone right now, in seconds, or null for an unknown zone. */
export function offsetOfZone(zone: string, at = new Date()): number | null {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(at).find((part) => part.type === "timeZoneName")?.value ?? "";
    if (name === "GMT") return 0;
    const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(name);
    return match ? (match[1] === "-" ? -1 : 1) * (Number(match[2]) * hour + Number(match[3]) * 60) : null;
  } catch { return null; }
}

const sign = (seconds: number) => (seconds < 0 ? "-" : "+");
const hhmm = (seconds: number) => `${String(Math.floor(Math.abs(seconds) / hour)).padStart(2, "0")}:${String((Math.abs(seconds) % hour) / 60).padStart(2, "0")}`;
/** Bracket text for a zone's current offset, always signed: UTC+00:00, UTC+02:00. */
export const bracketOffset = (seconds: number) => `UTC${sign(seconds)}${hhmm(seconds)}`;

// Typing '+2', 'utc+2', '+02:00' or 'gmt+2' all find an offset.
const keywords = (seconds: number) => {
  const h = Math.abs(seconds) / hour, short = Number.isInteger(h) ? String(h) : hhmm(seconds).replace(/^0/, "");
  return `${sign(seconds)}${short} utc${sign(seconds)}${short} gmt${sign(seconds)}${short} ${sign(seconds)}${hhmm(seconds)} utc${sign(seconds)}${hhmm(seconds)} ${short}`;
};

export function observesDst(zone: string, year = new Date().getUTCFullYear()) {
  const winter = offsetOfZone(zone, new Date(Date.UTC(year, 0, 15))), summer = offsetOfZone(zone, new Date(Date.UTC(year, 6, 15)));
  return winter !== null && summer !== null && winter !== summer;
}

const fixedOption = (seconds: number): ComboboxOption => ({
  value: `o:${seconds}`, label: offsetLabel(seconds), keywords: keywords(seconds),
});

const regionOption = (zone: string, now: Date): ComboboxOption => {
  const offset = offsetOfZone(zone, now) ?? 0;
  return {
    value: `z:${zone}`, label: `${zone.replaceAll("_", " ")} (${bracketOffset(offset)})`, keywords: `${zone} ${keywords(offset)}`,
    description: observesDst(zone, now.getUTCFullYear()) ? "Follows daylight saving" : "No daylight saving",
  };
};

let regionCache: { day: string; options: ComboboxOption[] } | undefined;
function regionOptions(now: Date) {
  const day = now.toISOString().slice(0, 10);
  if (regionCache?.day !== day) {
    const zones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    regionCache = { day, options: zones.filter((zone) => zone !== "UTC").map((zone) => regionOption(zone, now)) };
  }
  return regionCache.options;
}

/** Offsets that can also be saved as a report zone. */
export const REPORTING_OFFSETS = OFFSETS.filter((seconds) => zoneForOffset(seconds) !== null);

/**
 * One list for every time zone field: UTC, fixed offsets (value o:<seconds>), then regions (value z:<IANA>).
 * `current` is added when it is not in the list, so a saved zone always shows.
 */
export function timeZoneChoices(offsets: readonly number[], current: string, now = new Date()): ComboboxOption[] {
  const options = [fixedOption(0), ...offsets.filter((seconds) => seconds !== 0).map(fixedOption), ...regionOptions(now)];
  if (current && !options.some((option) => option.value === current)) {
    options.splice(1, 0, current.startsWith("z:") ? regionOption(current.slice(2), now) : fixedOption(Number(current.slice(2))));
  }
  return options;
}

/** The list value for a stored IANA reporting zone. Etc/GMT zones (written by this app) read back as fixed offsets. */
export function zoneValue(zone: string, now = new Date()) {
  if (zone === "UTC") return "o:0";
  if (/^Etc\/GMT[+-]\d+$/.test(zone)) {
    const offset = offsetOfZone(zone, now);
    if (offset !== null) return `o:${offset}`;
  }
  return `z:${zone}`;
}

/** The IANA zone to store for a list value, or null when a fixed offset has no zone of its own. */
export function zoneFromValue(value: string) {
  return value.startsWith("z:") ? value.slice(2) : zoneForOffset(Number(value.slice(2)));
}
