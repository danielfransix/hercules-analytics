import type { ReactNode } from "react";

/**
 * A line of facts joined by dots. When the line wraps, a dot that would start or end a row is clipped away,
 * so only dots between neighbours on the same row show. Each fact wraps as a unit where it can.
 */
export function Meta({ items, className = "" }: { items: ReactNode[]; className?: string }) {
  const facts = items.filter((item) => item !== null && item !== undefined && item !== false && item !== "");
  return <div className={"overflow-hidden " + className}>
    <p className="-ml-6 flex flex-wrap gap-y-0.5">
      {facts.map((fact, index) => <span key={index} className="relative pl-6 before:absolute before:left-[0.6rem] before:content-['·']">{fact}</span>)}
    </p>
  </div>;
}
