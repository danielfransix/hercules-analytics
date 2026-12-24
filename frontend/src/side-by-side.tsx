import { ArrowLeft, ArrowUpRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { accountUrl } from "./api";
import { Button } from "./components/atoms/Button";
import { maxCompare, pickedKey, removePicked, type Picked } from "./sideBySide";
import type { RouteProps } from "./shell";

/** A frame as tall as the page inside it, so the pane never needs its own scrollbar and the whole view scrolls together. */
function PaneFrame({ src, title, index }: { src: string; title: string; index: number }) {
  const frame = useRef<HTMLIFrameElement>(null);
  // Panes load one after another, so opening many at once does not ask the server for every page together.
  const [ready, setReady] = useState(index === 0);
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setReady(true), index * 350);
    return () => clearTimeout(timer);
  }, [ready, index]);
  const [height, setHeight] = useState(640);
  const observer = useRef<ResizeObserver>(undefined);
  useEffect(() => () => observer.current?.disconnect(), []);
  function watch() {
    const doc = frame.current?.contentDocument;
    if (!doc) return;
    observer.current?.disconnect();
    const measure = () => setHeight(Math.max(400, Math.ceil(doc.documentElement.scrollHeight)));
    observer.current = new ResizeObserver(measure);
    observer.current.observe(doc.documentElement);
    observer.current.observe(doc.body);
    measure();
  }
  return <iframe ref={frame} title={title} src={ready ? src : "about:blank"} onLoad={watch} scrolling="no" className="block w-full border-0" style={{ height, colorScheme: "light dark" }} />;
}

const pages = new Set(["positions", "orders", "deals"]);
const pageNames = { positions: "Position", orders: "Order", deals: "Deal" } as const;

function parseItems(value: string | null): Picked[] {
  const seen = new Set<string>();
  return (value ?? "").split(",").flatMap((entry) => {
    const [page, ...rest] = entry.split(":");
    const id = rest.join(":");
    if (!pages.has(page) || !id || seen.has(entry)) return [];
    seen.add(entry);
    return [{ page: page as Picked["page"], id, label: pageNames[page as Picked["page"]] + " #" + id }];
  }).slice(0, maxCompare);
}

/** Opens several records at once, each in its own pane. A pane is the real page in a frame, so it lays out for its own width. */
export function SideBySide(props: RouteProps) {
  const { account, search, navigate, revision } = props;
  const items = parseItems(search.get("items"));
  const scope = new URLSearchParams(search);
  scope.delete("items");
  const back = accountUrl(account.accountId, "activity", scope);

  function remove(item: Picked) {
    removePicked(account.accountId, item);
    const next = new URLSearchParams(search);
    const rest = items.filter((entry) => pickedKey(entry) !== pickedKey(item)).map(pickedKey);
    if (rest.length) next.set("items", rest.join(","));
    else next.delete("items");
    navigate(accountUrl(account.accountId, "view", next), true);
  }

  return <section className="grid min-w-0 gap-(--space-item)">
    <header className="grid gap-(--space-title-caption)">
      <a className="inline-flex w-fit items-center gap-2 text-xs font-semibold text-muted hover:text-foreground" href={back}><ArrowLeft size={14} aria-hidden="true" />Trading Activity</a>
      <h1 className="text-2xl font-bold tracking-tight sm:text-[32px]">Side by side</h1>
      <p className="text-sm text-muted">{items.length ? `${items.length} ${items.length === 1 ? "record" : "records"} · each pane is the full page for its record` : "No records selected."}</p>
    </header>
    {/* Panes share the width until each would drop below 40% of this container, then the row scrolls sideways instead. */}
    {items.length ? <div className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" style={{ containerType: "inline-size" }}><div className="grid min-w-full" style={{ gridAutoFlow: "column", gridAutoColumns: "minmax(40cqw, 1fr)" }}>
      {items.map((item, index) => {
        const query = new URLSearchParams(scope);
        query.set("embed", index === 0 ? "first" : "1");
        const src = accountUrl(account.accountId, item.page, query, item.id);
        return <div key={pickedKey(item)} className="grid min-w-0 grid-rows-[auto_1fr] border-l border-divider first:border-l-0">
          <div className={"flex items-center justify-between gap-3 py-2 pr-6 " + (index === 0 ? "pl-0" : "pl-6")}>
            <span className="flex min-w-0 items-center gap-3">
              <span className="min-w-0 truncate text-xs font-semibold text-muted">{item.label}</span>
              <a className="ha-link shrink-0 text-xs" href={accountUrl(account.accountId, item.page, scope, item.id)} target="_blank" rel="noopener">Expand<ArrowUpRight size={12} aria-hidden="true" /></a>
            </span>
            <Button variant="icon" className="shrink-0" aria-label={"Remove " + item.label} onClick={() => remove(item)}><X size={14} aria-hidden="true" /></Button>
          </div>
          <PaneFrame key={revision} title={item.label} src={src} index={index} />
        </div>;
      })}
    </div></div> : <p className="text-sm text-muted">Pick records in Trading Activity with the checkboxes, then choose View side by side.</p>}
  </section>;
}
