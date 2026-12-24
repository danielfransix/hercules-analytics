import { useMemo, useSyncExternalStore } from "react";

// Records picked in Trading Activity, kept across its tabs so a side-by-side view can mix closed positions, open positions, orders and deals.
export type Picked = { page: "positions" | "orders" | "deals"; id: string; label: string };
/** Most records the side-by-side view can show. The selection itself can hold any number. */
export const maxCompare = 20;

/** True when this page was opened inside a side-by-side pane. Read once, so in-pane navigation keeps it. */
export const embedded = new URLSearchParams(window.location.search).has("embed");
/** The leftmost pane drops its left padding so it lines up with the page title above the row. */
export const embeddedFirst = new URLSearchParams(window.location.search).get("embed") === "first";

const changed = "hercules-picked-change";
const storageKey = (accountId: string) => "hercules-picked:" + accountId;

function read(accountId: string): Picked[] {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey(accountId)) ?? "[]");
    return Array.isArray(value) ? value.filter((item) => item && typeof item.id === "string" && typeof item.page === "string") : [];
  } catch {
    return [];
  }
}

function write(accountId: string, items: Picked[]) {
  try { sessionStorage.setItem(storageKey(accountId), JSON.stringify(items)); } catch { /* the picks stay for this page load only */ }
  window.dispatchEvent(new Event(changed));
}

export const pickedKey = ({ page, id }: Pick<Picked, "page" | "id">) => page + ":" + id;

export function usePicked(accountId: string) {
  const raw = useSyncExternalStore(
    (listener) => { window.addEventListener(changed, listener); return () => window.removeEventListener(changed, listener); },
    () => sessionStorage.getItem(storageKey(accountId)) ?? "[]",
  );
  return useMemo(() => read(accountId), [accountId, raw]);
}

/** Adds or removes a record. */
export function togglePicked(accountId: string, item: Picked) {
  const items = read(accountId);
  const present = items.some((entry) => pickedKey(entry) === pickedKey(item));
  write(accountId, present ? items.filter((entry) => pickedKey(entry) !== pickedKey(item)) : [...items, item]);
}

export function addPicked(accountId: string, items: Picked[]) {
  const have = new Set(read(accountId).map(pickedKey));
  write(accountId, [...read(accountId), ...items.filter((item) => !have.has(pickedKey(item)))]);
}

export function removeManyPicked(accountId: string, items: Pick<Picked, "page" | "id">[]) {
  const gone = new Set(items.map(pickedKey));
  write(accountId, read(accountId).filter((entry) => !gone.has(pickedKey(entry))));
}

export function removePicked(accountId: string, item: Pick<Picked, "page" | "id">) {
  write(accountId, read(accountId).filter((entry) => pickedKey(entry) !== pickedKey(item)));
}

export function clearPicked(accountId: string) {
  write(accountId, []);
}
