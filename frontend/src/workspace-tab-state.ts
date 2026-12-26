import type { Page } from "./api";

const titles: Record<Page, string> = {
  overview: "Overview",
  activity: "Trading activity",
  performance: "Performance",
  runs: "Hercules Runs",
  journal: "Journal",
  settings: "Settings",
  positions: "Position",
  orders: "Order",
  deals: "Deal",
  compare: "Compare accounts",
  view: "Side by side",
};

export type WorkspaceTab = { id: number; href: string };
export type WorkspaceTabState = { tabs: WorkspaceTab[]; activeId: number; nextId: number };

const base = "https://workspace.invalid";

export function workspaceHref(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/accounts/") || /[\\\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const url = new URL(value, base);
    const path = url.pathname.replace(/\/$/, "");
    const parts = path.split("/").slice(2).map(decodeURIComponent);
    if (url.origin !== base || !path.startsWith("/accounts/") || url.hash || parts.length < 2 || parts.length > 4 ||
        !parts.every(part => part && !/[\/\\\u0000-\u001f\u007f]/.test(part)) || !Object.hasOwn(titles, parts[1])) return null;
    return path + url.search;
  } catch {
    return null;
  }
}

export function workspaceTabTitle(href: string): { title: string; accountId: string } {
  const url = new URL(href, base);
  const [, , accountId, page, record, subpage] = url.pathname.split("/").map(decodeURIComponent);
  const title = titles[page as Page];
  if ((page === "overview" || page === "compare") && record) return { title: "Chart data", accountId };
  if (page === "runs" && record) return { title: "Run " + record, accountId };
  if (subpage === "chart-data") return { title: title + " chart #" + record, accountId };
  return { title: record ? title + " #" + record : title, accountId };
}

function isTabId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value < Number.MAX_SAFE_INTEGER;
}

export function followWorkspaceLocation(state: WorkspaceTabState, href: string, historyId: unknown): WorkspaceTabState {
  const tab = state.tabs.find(item => item.id === historyId) ?? state.tabs.find(item => item.id === state.activeId)!;
  if (tab.href === href) return state.activeId === tab.id ? state : { ...state, activeId: tab.id };
  return { ...state, activeId: tab.id, tabs: state.tabs.map(item => item.id === tab.id ? { ...tab, href } : item) };
}

export function readWorkspaceTabs(raw: string | null, href: string, historyId: unknown): WorkspaceTabState {
  try {
    const stored: unknown = raw ? JSON.parse(raw) : null;
    if (stored && typeof stored === "object" && "tabs" in stored && Array.isArray(stored.tabs)) {
      const seen = new Set<number>();
      let nextId = 1;
      const tabs = stored.tabs.flatMap((item: unknown) => {
        if (!item || typeof item !== "object" || !("id" in item) || !("href" in item) ||
            !isTabId(item.id) || seen.has(item.id)) return [];
        const restoredHref = workspaceHref(item.href);
        if (!restoredHref) return [];
        seen.add(item.id);
        nextId = Math.max(nextId, item.id + 1);
        return [{ id: item.id, href: restoredHref }];
      });
      if (tabs.length) {
        const previousActive = "activeId" in stored ? tabs.find(tab => tab.id === stored.activeId) : undefined;
        const matching = previousActive?.href === href ? previousActive : tabs.find(tab => tab.href === href);
        const activeId = (matching ?? previousActive ?? tabs[0]).id;
        if ("nextId" in stored && isTabId(stored.nextId)) nextId = Math.max(nextId, stored.nextId);
        return followWorkspaceLocation({ tabs, activeId, nextId }, href, historyId);
      }
    }
  } catch {
    // Failed storage reads must leave the current page usable.
  }
  return { tabs: [{ id: 1, href }], activeId: 1, nextId: 2 };
}

export function addWorkspaceTab(state: WorkspaceTabState, href: string): WorkspaceTabState {
  const id = state.nextId;
  return { tabs: [...state.tabs, { id, href }], activeId: id, nextId: id + 1 };
}

export function closeWorkspaceTab(state: WorkspaceTabState, id: number): WorkspaceTabState {
  const index = state.tabs.findIndex(tab => tab.id === id);
  if (index === -1 || state.tabs.length === 1) return state;
  const tabs = state.tabs.filter(tab => tab.id !== id);
  return { ...state, tabs, activeId: state.activeId === id ? tabs[Math.min(index, tabs.length - 1)].id : state.activeId };
}
