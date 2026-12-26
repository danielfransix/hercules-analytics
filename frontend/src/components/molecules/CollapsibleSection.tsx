import { Minus, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

type CollapsibleSectionProps = {
  /** Page type that shares its open sections, e.g. "position": every position page opens the same sections. */
  scope: string;
  /** Stable id of this section within the scope. */
  id: string;
  title: string;
  description?: ReactNode;
  /** Shown beside the description once open, vertically centered with it. */
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
};

const storageKey = (scope: string) => `hercules-analytics-sections:${scope}`;

function readOpen(scope: string, id: string) {
  try { return JSON.parse(localStorage.getItem(storageKey(scope)) ?? "{}")[id] === true; }
  catch { return false; } // Storage can be unavailable or hold bad data: stay collapsed.
}

function writeOpen(scope: string, id: string, open: boolean) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(scope)) ?? "{}");
    localStorage.setItem(storageKey(scope), JSON.stringify({ ...saved, [id]: open }));
  } catch { /* Expanding still works for this visit when storage is unavailable. */ }
}

/** Expand a section before its page is shown, so someone sent there finds it open. */
export const openSection = (scope: string, id: string) => writeOpen(scope, id, true);

export function useSectionOpen(scope: string, id: string) {
  const [open, setOpen] = useState(() => readOpen(scope, id));

  // Side-by-side windows are separate pages of one origin: the storage event reaches the others when one toggles.
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === storageKey(scope)) setOpen(readOpen(scope, id)); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [scope, id]);

  function changeOpen(next: boolean) {
    if (next === open) return;
    setOpen(next);
    writeOpen(scope, id, next);
  }

  return [open, changeOpen] as const;
}

// Remount on a section identity change and reuse its open state across records of the same page type.
export function CollapsibleSection(props: CollapsibleSectionProps) {
  return <SectionDisclosure key={`${props.scope}:${props.id}`} {...props} />;
}

function SectionDisclosure({ scope, id, title, description, actions, className, children }: CollapsibleSectionProps) {
  const [open, setOpen] = useSectionOpen(scope, id);
  return <details className={`group/cs ${className ?? ""}`} open={open}
    onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden">
      <span className="flex items-center gap-2 text-xl font-bold">
        {title}
        <Plus size={17} className="shrink-0 group-open/cs:hidden" aria-hidden="true" />
        <Minus size={17} className="hidden shrink-0 group-open/cs:block" aria-hidden="true" />
      </span>
      {open && description && !actions && <span className="mt-(--space-title-caption) block text-[13px] font-normal text-muted">{description}</span>}
    </summary>
    {actions && <div className="mt-(--space-title-caption) flex flex-wrap items-center justify-between gap-4">
      <span className="text-[13px] text-muted">{description}</span>
      {actions}
    </div>}
    <div className="mt-(--space-heading-content)">{children}</div>
  </details>;
}
