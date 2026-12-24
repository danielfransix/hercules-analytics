import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

// Replaces the slow native title tooltip: shows ~80ms after hover or on keyboard focus, flips below when there is no room above.
export function Tooltip({ text, children, className }: { text: string; children: ReactNode; className?: string }) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const [spot, setSpot] = useState<{ x: number; y: number; below: boolean } | null>(null);
  const tooltip = useRef<HTMLSpanElement>(null);
  const timer = useRef<number>(0);

  useLayoutEffect(() => {
    if (!spot || !tooltip.current) return;
    const width = tooltip.current.getBoundingClientRect().width;
    const gutter = 12;
    const rightmost = document.documentElement.clientWidth - gutter - width;
    tooltip.current.style.left = `${Math.max(gutter, Math.min(spot.x - width / 2, rightmost))}px`;
  }, [spot, text]);

  function show() {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const box = anchor.current?.getBoundingClientRect();
      if (box) setSpot({ x: box.left + box.width / 2, y: box.top > 90 ? box.top - 8 : box.bottom + 8, below: box.top <= 90 });
    }, 80);
  }
  function hide() { window.clearTimeout(timer.current); setSpot(null); }
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!spot) return;
    // The position is computed once, so any scroll or resize would leave the tooltip floating.
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => { window.removeEventListener("scroll", hide, true); window.removeEventListener("resize", hide); };
  }, [spot]);

  return <>
    <span ref={anchor} tabIndex={0} className={className} aria-describedby={spot ? id : undefined}
      onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} onKeyDown={(event) => { if (event.key === "Escape") hide(); }}>{children}</span>
    {spot && createPortal(
      <span ref={tooltip} id={id} role="tooltip" className="ha-tooltip" style={{ top: spot.y, transform: spot.below ? undefined : "translateY(-100%)" }}>{text}</span>,
      document.body,
    )}
  </>;
}
