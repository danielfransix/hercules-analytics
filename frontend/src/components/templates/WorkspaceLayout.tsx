import type { ReactNode } from "react";

export function WorkspaceLayout({ sidebar, children, skipToContent }: {
  sidebar: ReactNode; children: ReactNode; skipToContent?: boolean;
}) {
  return (
    <div className="analytics-shell">
      {skipToContent && <a className="skip-link" href="#main-content">Skip to content</a>}
      {sidebar}
      <div className="analytics-workspace">{children}</div>
    </div>
  );
}
