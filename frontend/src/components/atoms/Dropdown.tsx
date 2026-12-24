import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

export type DropdownOption = { value: string; label: string; disabled?: boolean };
export type DropdownProps = {
  label: string;
  value: string;
  options: readonly DropdownOption[];
  onValueChange: (value: string) => void;
  variant?: "outlined" | "borderless" | "heading";
  id?: string;
  name?: string;
  className?: string;
  disabled?: boolean;
  required?: boolean;
};

export function Dropdown({
  label, value, options, onValueChange, variant = "outlined", id, name, className, disabled, required,
}: DropdownProps) {
  const popupId = useId();
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const activeOption = useRef<HTMLLIElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeValue, setActiveValue] = useState<string>();
  const current = options.find((option) => option.value === value);
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = open ? options.filter((option) => !terms.length || terms.every((term) => option.label.toLowerCase().includes(term))) : [];
  const enabled = matches.filter((option) => !option.disabled);
  const active = enabled.find((option) => option.value === activeValue) ?? enabled[0];

  useEffect(() => {
    activeOption.current?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  useEffect(() => {
    if (disabled && popup.current?.matches(":popover-open")) popup.current.hidePopover();
  }, [disabled]);

  function close() {
    popup.current?.hidePopover();
    trigger.current?.focus();
  }

  function pick(option: DropdownOption) {
    if (option.disabled) return;
    close();
    onValueChange(option.value);
  }

  return (
    <>
      {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
      <button type="button" ref={trigger} id={id} aria-label={label} aria-describedby={current ? `${popupId}-value` : undefined}
        aria-expanded={open} aria-haspopup="listbox" popoverTarget={popupId} title={current?.label} disabled={disabled}
        className={`ha-dropdown ha-dropdown-${variant} ${className ?? ""}`}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            popup.current?.showPopover({ source: event.currentTarget });
          }
        }}>
        <span id={`${popupId}-value`} className="ha-dropdown-value">{current?.label ?? label}</span>
        <span className="ha-dropdown-icon" aria-hidden="true"><ChevronDown size={variant === "heading" ? 17 : 14} /></span>
      </button>
      <div ref={popup} id={popupId} popover="auto" className="ha-dropdown-menu ha-search-dropdown"
        onToggle={(event) => {
          const opened = event.currentTarget.matches(":popover-open");
          setOpen(opened);
          setQuery("");
          setActiveValue(value);
          if (opened) input.current?.focus();
        }}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next && next !== trigger.current && !event.currentTarget.contains(next)) popup.current?.hidePopover();
        }}>
        <div className="ha-dropdown-search">
          <Search size={15} aria-hidden="true" />
          <input ref={input} type="text" role="combobox" aria-label={`Search ${label.toLowerCase()}`} aria-controls={listId}
            aria-expanded={open} aria-autocomplete="list" aria-required={required}
            aria-activedescendant={active ? `${listId}-${matches.indexOf(active)}` : undefined}
            value={query} placeholder="Search options" onChange={(event) => {
              setQuery(event.target.value);
              setActiveValue(undefined);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close();
              } else if (event.key === "Enter") {
                event.preventDefault();
                if (active) pick(active);
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
                if (query && (event.key === "Home" || event.key === "End")) return;
                event.preventDefault();
                const index = active ? enabled.indexOf(active) : 0;
                const next = event.key === "Home" ? 0 : event.key === "End" ? enabled.length - 1
                  : index + (event.key === "ArrowDown" ? 1 : -1);
                setActiveValue(enabled[Math.max(0, Math.min(next, enabled.length - 1))]?.value);
              }
            }} />
        </div>
        <ul id={listId} role="listbox" aria-label={label} className="ha-dropdown-results">
          {matches.map((option, index) => (
            <li key={option.value} id={`${listId}-${index}`} ref={active === option ? activeOption : undefined}
              role="option" aria-selected={option.value === value} aria-disabled={option.disabled}
              data-highlighted={active === option || undefined} data-state={option.value === value ? "checked" : undefined}
              data-disabled={option.disabled || undefined} className="ha-dropdown-option" title={option.label}
              onMouseMove={() => { if (!option.disabled) setActiveValue(option.value); }}
              onMouseDown={(event) => event.preventDefault()} onClick={() => pick(option)}>
              <span className="ha-dropdown-value">{option.label}</span>
              {option.value === value && <Check size={14} aria-hidden="true" />}
            </li>
          ))}
        </ul>
        {open && !matches.length && <p className="ha-combobox-empty" role="status">No matches</p>}
      </div>
    </>
  );
}
