import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

export type SortState = { key: string; dir: "asc" | "desc" };
type Value = number | string | null | undefined;

/** A column header that sorts its table. Pass the active sort and the click handler. */
export function SortTh({ id, label, sort, onSort, className = "" }: {
  id: string; label: ReactNode; sort: SortState | null; onSort: (id: string) => void; className?: string;
}) {
  const active = sort?.key === id;
  const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return <th scope="col" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={"whitespace-nowrap " + className}>
    <button type="button" className={"group/sort inline-flex items-center gap-1 hover:text-foreground " + (className.includes("text-right") ? "flex-row-reverse" : "")} onClick={() => onSort(id)}>
      {label}<Icon size={12} aria-hidden="true" className={active ? "" : "opacity-0 group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60"} />
    </button>
  </th>;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function compare(a: Value, b: Value) {
  return typeof a === "number" && typeof b === "number" ? a - b : collator.compare(String(a), String(b));
}

/** Client-side sorting for tables that hold all of their rows. A missing value always sorts last. */
export function useTableSort<T>(rows: readonly T[], accessors: Record<string, (row: T) => Value>, initial: SortState | null = null, textKeys: readonly string[] = []) {
  const [sort, setSort] = useState<SortState | null>(initial);
  const sorted = useMemo(() => {
    const read = sort && accessors[sort.key];
    if (!read) return rows;
    const present = rows.filter((row) => read(row) != null && read(row) !== "");
    const missing = rows.filter((row) => read(row) == null || read(row) === "");
    present.sort((a, b) => compare(read(a), read(b)) * (sort.dir === "asc" ? 1 : -1));
    return [...present, ...missing];
    // The accessors are stable per table, so only the rows and the sort decide the order.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);
  const onSort = (key: string) => setSort((current) => current?.key === key
    ? { key, dir: current.dir === "asc" ? "desc" : "asc" }
    : { key, dir: textKeys.includes(key) ? "asc" : "desc" });
  return { rows: sorted, sort, onSort };
}
