import { Info } from "lucide-react";
import { Button } from "./components/atoms/Button";
import { Tooltip } from "./components/atoms/Tooltip";

declare global {
  interface Window {
    herculesDesktopVersion?: string;
  }
}

type DesktopAction = "backup" | "restore" | "import" | "logs" | "check-updates" | "quit";

function ActionRow({ action, title, label, detail, detailsInTooltips }: {
  action: DesktopAction; title: string; label: string; detail?: string; detailsInTooltips?: boolean;
}) {
  return <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3 first:pt-0 last:pb-0">
    <div className="grid gap-1">
      <p className={detailsInTooltips ? "flex items-center gap-2 text-sm font-semibold" : "font-semibold"}>
        {title}
        {detail && detailsInTooltips && <Tooltip text={detail} className="shrink-0 rounded text-muted">
          <Info size={14} role="img" aria-label={"About " + title.toLowerCase()} />
        </Tooltip>}
      </p>
      {detail && !detailsInTooltips && <p className="text-sm text-muted">{detail}</p>}
    </div>
    <Button onClick={() => window.location.assign(`/__desktop/${action}`)}>{label}</Button>
  </li>;
}

export function DesktopDataActions({ detailsInTooltips }: { detailsInTooltips?: boolean }) {
  return <ul className="divide-y divide-divider">
    <ActionRow detailsInTooltips={detailsInTooltips} action="backup" title="Back up your data" label="Back up…" detail="Save a copy of your local data." />
    <ActionRow detailsInTooltips={detailsInTooltips} action="restore" title="Restore from a backup" label="Restore backup…" detail="Replace the local data with a backup." />
    <ActionRow detailsInTooltips={detailsInTooltips} action="import" title="Data from another installation" label="Import existing data…" detail="Bring in data from another Hercules Analytics installation." />
  </ul>;
}

export function DesktopAppActions({ detailsInTooltips }: { detailsInTooltips?: boolean }) {
  const version = window.herculesDesktopVersion;
  return <div className="grid gap-5">
    {version && <p className="text-sm text-muted">Hercules Analytics {version}</p>}
    <ul className="divide-y divide-divider">
      <ActionRow detailsInTooltips={detailsInTooltips} action="check-updates" title="App updates" label="Check for updates" detail="Updates install when you close the app." />
      <ActionRow detailsInTooltips={detailsInTooltips} action="logs" title="Diagnostic logs" label="Open log folder" />
      <ActionRow detailsInTooltips={detailsInTooltips} action="quit" title="Close Hercules Analytics" label="Quit" />
    </ul>
  </div>;
}
