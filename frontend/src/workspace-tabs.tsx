import { Plus, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  addWorkspaceTab, closeWorkspaceTab, followWorkspaceLocation, readWorkspaceTabs,
  workspaceHref, workspaceTabTitle, type WorkspaceTabState,
} from "./workspace-tab-state";
import "./workspace-tabs.css";

const storageKey = "hercules-analytics-workspace-tabs";

type TabNavigate = (href: string, replace?: boolean, workspaceTabId?: number) => void;

function restore(href: string, historyId: unknown) {
  let saved = null;
  try { saved = window.sessionStorage.getItem(storageKey); } catch { /* storage can be disabled */ }
  return readWorkspaceTabs(saved, href, historyId);
}

export function useWorkspaceTabs(href: string, defaultHref: string | undefined, navigate: TabNavigate, enabled = true) {
  const currentHref = enabled ? workspaceHref(href) : null;
  const historyId = window.history.state?.workspaceTabId;
  const [state, setState] = useState<WorkspaceTabState | null>(() => currentHref ? restore(currentHref, historyId) : null);

  useLayoutEffect(() => {
    if (!currentHref) return;
    setState(value => value ? followWorkspaceLocation(value, currentHref, historyId) : restore(currentHref, historyId));
  }, [currentHref, historyId]);

  useLayoutEffect(() => {
    if (!state || !currentHref || state.tabs.find(item => item.id === state.activeId)?.href !== currentHref) return;
    const activeInHistory = window.history.state?.workspaceTabId;
    if (activeInHistory !== state.activeId && !state.tabs.some(tab => tab.id === activeInHistory)) {
      window.history.replaceState({ ...window.history.state, workspaceTabId: state.activeId }, "");
    }
  }, [state, currentHref]);

  useEffect(() => {
    if (!state || !currentHref) return;
    try { window.sessionStorage.setItem(storageKey, JSON.stringify(state)); } catch { /* the tab list stays usable */ }
  }, [state, currentHref]);

  function open(destination: string) {
    const normalized = workspaceHref(destination);
    if (!state || !currentHref || !normalized) return false;
    const next = addWorkspaceTab(state, normalized);
    setState(next);
    navigate(normalized, false, next.activeId);
    return true;
  }

  function select(id: number) {
    if (!state || !currentHref || id === state.activeId) return;
    const tab = state.tabs.find(item => item.id === id);
    if (!tab) return;
    setState({ ...state, activeId: id });
    navigate(tab.href, false, id);
  }

  function close(id: number) {
    if (!state || !currentHref) return;
    const next = closeWorkspaceTab(state, id);
    if (next === state) return;
    setState(next);
    if (next.activeId !== state.activeId) navigate(next.tabs.find(tab => tab.id === next.activeId)!.href, false, next.activeId);
  }

  return {
    activeId: state?.activeId,
    tabs: state?.tabs ?? [],
    canOpen: !!(currentHref && defaultHref),
    open, select, close,
    openDefault: () => !!defaultHref && open(defaultHref),
  };
}

export function WorkspaceTabs({ workspace, accounts = [] }: {
  workspace: ReturnType<typeof useWorkspaceTabs>;
  accounts?: readonly { accountId: string; label: string }[];
}) {
  const strip = useRef<HTMLDivElement>(null);
  const { tabs, activeId, select, close, openDefault, canOpen } = workspace;

  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId]);

  function focusTab(id: number | undefined) {
    strip.current?.querySelector<HTMLButtonElement>(`[data-workspace-tab="${id}"]`)?.focus();
  }

  function handleKeys(event: KeyboardEvent<HTMLButtonElement>, index: number, id: number) {
    if (event.key === "Delete" && tabs.length > 1) {
      event.preventDefault();
      close(id);
      focusTab((tabs[index + 1] ?? tabs[index - 1])?.id);
      return;
    }
    const forward = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
    const last = tabs.length - 1;
    const destination = event.key === "Home" ? 0 : event.key === "End" ? last :
      event.key === "ArrowLeft" ? (index - forward + tabs.length) % tabs.length :
      event.key === "ArrowRight" ? (index + forward + tabs.length) % tabs.length : null;
    if (destination === null) return;
    event.preventDefault();
    focusTab(tabs[destination]?.id);
  }

  if (!tabs.length) return null;
  const labeled = tabs.map(tab => ({ ...tab, ...workspaceTabTitle(tab.href) }));
  return <div className="ha-workspace-tabs">
    <div ref={strip} role="tablist" aria-label="Workspace tabs" className="ha-workspace-tab-list">
      {labeled.map((tab, index) => {
        const active = tab.id === activeId;
        const account = accounts.find(item => item.accountId === tab.accountId);
        const repeatsAcrossAccounts = account && labeled.some(item => item.title === tab.title && item.accountId !== tab.accountId);
        const title = repeatsAcrossAccounts ? `${tab.title} · ${account.label}` : tab.title;
        return <div key={tab.id} className="ha-workspace-tab" data-active={active || undefined}
          onAuxClick={event => { if (event.button === 1) { event.preventDefault(); close(tab.id); } }}>
          <button type="button" role="tab" aria-controls="main-content" aria-selected={active} title={title}
            data-workspace-tab={tab.id} tabIndex={active ? 0 : -1} onClick={() => select(tab.id)}
            onKeyDown={event => handleKeys(event, index, tab.id)}>{title}</button>
          {tabs.length > 1 && <button type="button" className="ha-workspace-tab-close" tabIndex={-1}
            aria-label={`Close ${title} tab`} title="Close tab" onClick={() => {
              close(tab.id);
              focusTab(active ? (tabs[index + 1] ?? tabs[index - 1])?.id : activeId);
            }}><X size={15} aria-hidden="true" /></button>}
        </div>;
      })}
    </div>
    <button type="button" className="ha-workspace-tab-add" aria-label="New tab" title="New tab" disabled={!canOpen}
      onClick={() => {
        if (openDefault()) requestAnimationFrame(() => strip.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus());
      }}><Plus size={18} aria-hidden="true" /></button>
  </div>;
}
