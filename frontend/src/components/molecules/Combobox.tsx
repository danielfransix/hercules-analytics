import { Check, ChevronDown, Search } from "lucide-react";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";

export type ComboboxOption = { value: string; label: string; description?: string; badge?: string; keywords?: string };

type ComboboxProps = {
  label: string;
  options: readonly ComboboxOption[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  emptyText?: string;
  loading?: boolean;
  disabled?: boolean;
  className?: string;
  footer?: ReactNode;
  onOpen?: () => void;
};

const renderLimit = 100; // keeps lists of thousands of options fast

// Searchable single select for long lists: type to filter, arrows to move, Enter to pick.
export function Combobox({ label, options, value, onValueChange, placeholder = "Search", emptyText = "No matches", loading, disabled, className, footer, onOpen }: ComboboxProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const current = options.find((option) => option.value === value);
  const shown = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return options.filter((option) => {
      const haystack = `${option.label} ${option.description ?? ""} ${option.keywords ?? ""}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [options, query]);

  const visible = shown.slice(0, renderLimit);

  function openList() {
    setOpen(true);
    setActive(0);
    onOpen?.();
  }

  function closeList() {
    setOpen(false);
    setQuery("");
  }

  function pick(option?: ComboboxOption) {
    if (!option) return;
    onValueChange(option.value);
    closeList();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openList();
        return;
      }
      const next = Math.max(0, Math.min(active + (event.key === "ArrowDown" ? 1 : -1), visible.length - 1));
      setActive(next);
      list.current?.children.item(next)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      pick(visible[active]);
    } else if (event.key === "Escape" && open) {
      event.stopPropagation();
      closeList();
    }
  }

  return <div className={`ha-combobox ${className ?? ""}`} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) closeList(); }}>
    <div className="ha-combobox-field">
      <Search size={15} className="text-muted" aria-hidden="true" />
      <input ref={input} role="combobox" aria-label={label} aria-expanded={open} aria-controls={open ? id : undefined} aria-autocomplete="list" disabled={disabled}
        aria-activedescendant={open && visible[active] ? `${id}-${active}` : undefined} className="ha-combobox-input"
        value={open ? query : current?.label ?? ""} placeholder={current?.label ?? placeholder}
        onFocus={() => { if (!open) openList(); }} onClick={() => { if (!open) openList(); }} onChange={(event) => {
          if (!open) openList();
          setQuery(event.target.value);
          setActive(0);
          if (list.current) list.current.scrollTop = 0;
        }} onKeyDown={onKeyDown} />
      <button type="button" tabIndex={-1} aria-label={open ? `Hide ${label} options` : `Show ${label} options`} aria-expanded={open}
        aria-controls={open ? id : undefined} disabled={disabled} className="cursor-pointer text-muted disabled:cursor-default"
        onMouseDown={(event) => event.preventDefault()} onClick={() => {
          if (open) closeList();
          else if (document.activeElement === input.current) openList();
          else input.current?.focus();
        }}><ChevronDown size={14} aria-hidden="true" /></button>
    </div>
    {open && <div className="ha-dropdown-menu ha-combobox-menu">
      <ul ref={list} id={id} role="listbox" aria-label={label} className="ha-combobox-list">
        {visible.map((option, index) => <li key={option.value} id={`${id}-${index}`} role="option" aria-selected={option.value === value}
          data-highlighted={index === active || undefined} className="ha-dropdown-option ha-combobox-option"
          onMouseEnter={() => setActive(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(option)}>
          <span className="min-w-0">
            <span className="flex items-center gap-2"><span className="truncate">{option.label}</span>{option.badge && <span className="status-chip status-good shrink-0">{option.badge}</span>}</span>
            {option.description && <span className="block truncate text-xs font-normal text-muted">{option.description}</span>}
          </span>
          {option.value === value && <Check size={14} aria-hidden="true" />}
        </li>)}
      </ul>
      {(loading || !shown.length || shown.length > visible.length) && <p className="ha-combobox-empty" role="status">
        {loading ? "Searching…" : !shown.length ? emptyText : `${shown.length - visible.length} more, keep typing`}
      </p>}
      {footer && <div className="ha-combobox-footer">{footer}</div>}
    </div>}
  </div>;
}
