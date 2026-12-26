import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Tooltip } from "../atoms/Tooltip";
import "./scroll-table.css";

// A wide table scrolls sideways; the extra bar on top saves scrolling to the bottom of a long table to reach it.
export function ScrollTable({ children }: { children: ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const measure = () => {
      const { clientWidth, scrollWidth } = element;
      setWidth(clientWidth > 0 && scrollWidth > clientWidth ? scrollWidth : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (top.current && body.current) top.current.scrollLeft = body.current.scrollLeft;
  }, [width]);

  // The second bar only moves when it differs, so the two never echo each other.
  const follow = (from: HTMLDivElement, to: HTMLDivElement | null) => {
    if (to && to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
  };

  const overflows = width > 0;
  return <div className="ha-scroll-table">
    {overflows && <div ref={top} className="ha-scroll-table-bar ha-scroll-table-top" tabIndex={-1} aria-hidden="true"
      onScroll={(event) => follow(event.currentTarget, body.current)}>
      <div style={{ width }} />
    </div>}
    <div ref={body} className="ha-scroll-table-bar" tabIndex={overflows ? 0 : undefined}
      role={overflows ? "group" : undefined} aria-label={overflows ? "Scrollable table" : undefined}
      onScroll={(event) => follow(event.currentTarget, top.current)}>{children}</div>
  </div>;
}

// One line of text that ends in an ellipsis when it does not fit, and shows all of it in a tooltip then.
export function Clip({ text, className = "" }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setClipped(element.scrollWidth > element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text]);

  const line = <span ref={ref} className={`block truncate ${className}`}>{text}</span>;
  return clipped ? <Tooltip text={text} className="block">{line}</Tooltip> : line;
}
