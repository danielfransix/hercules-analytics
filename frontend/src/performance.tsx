import { ScrollTable } from "./components/molecules/ScrollTable";
import { ArrowRight } from "lucide-react";
import { accountApi, accountUrl, useResource, type SourceState } from "./api";
import { amountCell, dateScope, headingClass, tableClass } from "./activity";
import { Metric } from "./components/molecules/Metric";
import { SegmentedControl } from "./components/molecules/SegmentedControl";
import type { RouteProps } from "./shell";

type Period = { period: string; net: string; deals: number };
type Response = {
  rows: Period[]; count: number; state: SourceState;
  scope: { from: string; to: string; timezone: string; tab: string };
};

// Each row is a day or month; opening it lists the closed positions inside that period.
function periodLink({ account, search }: RouteProps, id: string, monthly: boolean, scope?: Response["scope"]) {
  const end = new Date((monthly ? id + "-01" : id) + "T00:00:00Z");
  if (monthly) end.setUTCMonth(end.getUTCMonth() + 1); else end.setUTCDate(end.getUTCDate() + 1);
  const beginning = monthly ? id + "-01" : id;
  const ending = end.toISOString().slice(0, 10);
  const zone = scope?.timezone ?? account.reportingZone;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  const query = dateScope(search);
  query.set("tab", "closed");
  query.set("tz", zone);
  query.set("from", scope && day.format(new Date(scope.from)) >= beginning ? scope.from : beginning);
  query.set("to", scope && day.format(new Date(scope.to)) <= ending ? scope.to : ending);
  return accountUrl(account.accountId, "activity", query);
}

export function Performance(props: RouteProps) {
  const { account, search, navigate, revision } = props;
  const tab = search.get("tab") === "monthly" ? "monthly" : "daily";
  const monthly = tab === "monthly";
  const query = new URLSearchParams(search);
  query.set("tab", tab);
  query.set("limit", "250");
  const resource = useResource<Response>(accountApi(account.accountId, "activity", query), revision);
  const rows = resource.data?.rows ?? [];
  const net = rows.reduce((total, row) => total + Number(row.net), 0);
  const deals = rows.reduce((total, row) => total + row.deals, 0);
  const wins = rows.filter((row) => Number(row.net) > 0).length;
  const peak = Math.max(1, ...rows.map((row) => Math.abs(Number(row.net))));
  const chart = [...rows].reverse();
  return (
    <section className="grid min-w-0 gap-(--space-page-title)">
      <header><h1 className={headingClass}>Performance</h1></header>
      <section className="grid min-w-0 gap-(--space-item)" aria-busy={resource.loading}>
        <SegmentedControl label="Period" value={tab}
          items={(["daily", "monthly"] as const).map((value) => {
            const next = dateScope(search);
            next.set("tab", value);
            return { value, label: value === "daily" ? "Daily" : "Monthly", href: accountUrl(account.accountId, "performance", next) };
          })} />
        {resource.data && rows.length > 0 ? <>
          <dl className="grid gap-(--space-item) sm:grid-cols-3">
            <Metric label="Net P&L" value={amountCell(String(net), account.currency)} />
            <Metric label={monthly ? "Profitable months" : "Profitable days"} value={wins + " of " + rows.length} />
            <Metric label="Deals" value={deals.toLocaleString()} />
          </dl>
          <div className="flex h-32 items-stretch gap-2 border-b-0" role="img" aria-label={"Net P&L per " + (monthly ? "month" : "day")}>
            {chart.map((row) => {
              const value = Number(row.net);
              const height = Math.max(2, Math.abs(value) / peak * 50);
              return <div key={row.period} className="relative min-w-0 max-w-14 flex-1 before:absolute before:inset-x-0 before:top-1/2 before:h-px before:bg-divider" title={row.period + ": " + row.net}>
                <div className={"absolute inset-x-0 rounded-sm " + (value < 0 ? "top-1/2 bg-danger" : "bottom-1/2 bg-[var(--analytics-success)]")} style={{ height: height + "%" }} />
              </div>;
            })}
          </div>
          <ScrollTable>
            <table className={tableClass}>
              <caption className="sr-only">{monthly ? "Monthly" : "Daily"} performance</caption>
              <thead><tr><th scope="col">{monthly ? "Trading month" : "Trading day"}</th><th scope="col">Deals</th><th scope="col">Net P&L</th></tr></thead>
              <tbody>{rows.map((row) => {
                const href = periodLink(props, row.period, monthly, resource.data?.scope);
                return <tr key={row.period}>
                  <td><a href={href} className="ha-link whitespace-nowrap tabular-nums" onClick={(event) => {
                    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
                    event.preventDefault(); navigate(href);
                  }}>{row.period}<ArrowRight size={13} aria-hidden="true" /></a></td>
                  <td className="tabular-nums">{row.deals}</td>
                  <td className="tabular-nums">{amountCell(row.net, account.currency)}</td>
                </tr>;
              })}</tbody>
            </table>
          </ScrollTable>
        </> : <p className="text-sm text-muted">{resource.loading ? "Loading…" : "No " + (monthly ? "months" : "days") + " with trading in this date range."}</p>}
      </section>
    </section>
  );
}
