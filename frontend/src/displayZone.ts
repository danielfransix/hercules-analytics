import { useSyncExternalStore } from "react";
import type { Account } from "./api";
import { brokerReportZone } from "./timezoneOffsets";

// Global (all accounts) choice of the time zone data is shown in: each account's broker zone, or the user's own.
export type DisplayZone = { mode: "broker" | "user"; zone: string };
const key = "hercules-analytics-display-zone";
const changed = "hercules-analytics-display-zone-change";
const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export function displayZonePreference(): DisplayZone {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (value && (value.mode === "broker" || value.mode === "user") && typeof value.zone === "string" && isZone(value.zone)) return value;
  } catch { /* fall through to the default */ }
  return { mode: "broker", zone: browserZone };
}

export function setDisplayZone(value: DisplayZone) {
  localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new Event(changed));
}

/** The zone to show an account's data in. */
export function displayZone(account: Account) {
  const { mode, zone } = displayZonePreference();
  return mode === "user" ? zone : brokerReportZone(account.clockPolicy);
}

export function isZone(value: string) {
  try { new Intl.DateTimeFormat(undefined, { timeZone: value }); return true; } catch { return false; }
}

export function useDisplayZone() {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener(changed, listener);
      window.addEventListener("storage", listener);
      return () => { window.removeEventListener(changed, listener); window.removeEventListener("storage", listener); };
    },
    () => localStorage.getItem(key) ?? "",
  );
}
