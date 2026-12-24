import type { ReactNode } from "react";

type Segment<T extends string> = { value: T; label: ReactNode; href?: string; ariaLabel?: string; disabled?: boolean };

export function SegmentedControl<T extends string>({ label, items, value, onValueChange, className }: {
  label: string; items: readonly Segment<T>[]; value: T; onValueChange?: (value: T) => void; className?: string;
}) {
  const segments = items.map((item) => item.href !== undefined ? (
    <a key={item.value} className="ha-segment" href={item.href} aria-label={item.ariaLabel} aria-current={item.value === value ? "page" : undefined}>{item.label}</a>
  ) : (
    <button key={item.value} type="button" className="ha-segment" disabled={item.disabled} aria-label={item.ariaLabel} aria-pressed={item.value === value} onClick={() => onValueChange?.(item.value)}>{item.label}</button>
  ));
  const styles = `ha-segments ${className ?? ""}`;
  return items.some((item) => item.href !== undefined)
    ? <nav className={styles} aria-label={label}>{segments}</nav>
    : <div className={styles} role="group" aria-label={label}>{segments}</div>;
}
