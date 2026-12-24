import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

// Replaces the slow native title tooltip: shows ~80ms after hover or on keyboard focus, flips below when there is no room above.
export function Tooltip({ text, children, className }: { text: string; children: ReactNode; className?: string }) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const [spot, setSpot] = useState<{ x: number; y: number; below: boolean } | null>(null);
  const timer = useRef<number>(0);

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
      <span id={id} role="tooltip" className="ha-tooltip" style={{ left: spot.x, top: spot.y, transform: `translate(-50%, ${spot.below ? "0" : "-100%"})` }}>{text}</span>,
      document.body,
    )}
  </>;
}
