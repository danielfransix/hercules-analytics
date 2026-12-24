import { createRoot } from "react-dom/client";
import "@fontsource-variable/elms-sans/wght.css";
import { Shell, type RouteProps } from "./shell";
import { ChartDataPage, Compare, Overview } from "./overview";
import { Activity, TradeDetail } from "./activity";
import { Performance } from "./performance";
import { SideBySide } from "./side-by-side";
import { Journal, JournalEntry, Settings } from "./journal-settings";
import { CollapsibleSection } from "./components/molecules/CollapsibleSection";
import { Runs } from "./runs";
import { PositionChartData, ReviewActions, TradeNews } from "./review-actions";
import "./styles.css";

const pageTitles: Record<RouteProps["page"], string> = {
  overview: "Account overview",
  activity: "Trading activity",
  performance: "Performance",
  runs: "Hercules Runs",
  journal: "Journal",
  settings: "Settings",
  positions: "Position detail",
  orders: "Order detail",
  deals: "Deal detail",
  compare: "Compare accounts",
  view: "Side by side",
};

function renderRoute(props: RouteProps) {
  const { page, account } = props;
  if ((page === "overview" || page === "compare") && props.recordId) return <ChartDataPage key={page + props.recordId} {...props} />;
  if (page === "overview") return <Overview {...props} />;
  if (page === "view") return <SideBySide {...props} />;
  if (page === "compare") return <Compare {...props} />;
  if (page === "activity") return <Activity {...props} />;
  if (page === "performance") return <Performance {...props} />;
  if (page === "journal") return <Journal {...props} />;
  if (page === "settings") return <Settings {...props} />;
  if (page === "runs") return <Runs {...props} />;
  if (page === "positions" || page === "orders" || page === "deals") {
    if (page === "positions" && props.recordId && props.subpage === "chart-data") return <PositionChartData key={props.recordId} {...props} />;
    const detailKey = account.accountId + ":" + page + ":" + props.recordId;
    return <TradeDetail {...props} review={page !== "deals" && <ReviewActions key={detailKey} {...props} />}
      news={page !== "deals" && <TradeNews key={detailKey} {...props} />} note={page === "positions" && props.recordId && (
        <CollapsibleSection scope="position" id="journal" title="Trade journal">
          <JournalEntry key={account.accountId + ":" + props.recordId} account={account} kind="position" entryKey={props.recordId} revision={props.revision} />
        </CollapsibleSection>
      )} />;
  }
  return (
    <section>
      <h1 className="text-3xl font-semibold tracking-tight">{pageTitles[page]}</h1>
      <p className="mt-2 text-muted">{account.label} · {account.server} · {account.currency}</p>
    </section>
  );
}

function App() {
  return <Shell render={renderRoute} />;
}

const theme = localStorage.getItem("hercules-analytics-theme");
if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;

const root = document.getElementById("root");
if (!root) throw new Error("Missing Hercules Analytics root element");

createRoot(root).render(<App />);
