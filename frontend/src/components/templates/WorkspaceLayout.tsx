import type { ReactNode } from "react";

export function WorkspaceLayout({ sidebar, children, skipToContent, topBar }: {
  sidebar: ReactNode; children: ReactNode; skipToContent?: boolean; topBar?: ReactNode;
}) {
  return (
    <div className={topBar ? "analytics-shell analytics-shell-tabbed" : "analytics-shell"}>
      {skipToContent && <a className="skip-link" href="#main-content">Skip to content</a>}
      {topBar && <div className="analytics-window-tabs">{topBar}</div>}
      {sidebar}
      <div className="analytics-workspace">{children}</div>
    </div>
  );
}
