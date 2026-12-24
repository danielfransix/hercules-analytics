import * as Select from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import { useId } from "react";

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

const valuePrefix = "option:";

export function Dropdown({
  label, value, options, onValueChange, variant = "outlined", id, name, className, disabled, required,
}: DropdownProps) {
  const current = options.find((option) => option.value === value);
  const valueId = useId();
  return (
    <Select.Root value={current ? valuePrefix + value : ""} onValueChange={(next) => onValueChange(next.slice(valuePrefix.length))} disabled={disabled} required={required}>
      {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
      <Select.Trigger id={id} aria-label={label} aria-describedby={current ? valueId : undefined} title={current?.label} className={`ha-dropdown ha-dropdown-${variant} ${className ?? ""}`}>
        <span id={valueId} className="ha-dropdown-value"><Select.Value placeholder={label} /></span>
        <Select.Icon className="ha-dropdown-icon" asChild>
          <span aria-hidden="true"><ChevronDown size={variant === "heading" ? 17 : 14} /></span>
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content className="ha-dropdown-menu" position="popper" sideOffset={6} collisionPadding={12} aria-label={label}>
          <Select.ScrollUpButton className="ha-dropdown-scroll" aria-hidden="true"><ChevronDown className="rotate-180" size={14} /></Select.ScrollUpButton>
          <Select.Viewport>
            {options.map((option) => (
              <Select.Item key={option.value} value={valuePrefix + option.value} disabled={option.disabled} className="ha-dropdown-option" title={option.label}>
                <span className="ha-dropdown-value"><Select.ItemText>{option.label}</Select.ItemText></span>
                <Select.ItemIndicator><Check size={14} aria-hidden="true" /></Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
          <Select.ScrollDownButton className="ha-dropdown-scroll" aria-hidden="true"><ChevronDown size={14} /></Select.ScrollDownButton>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
