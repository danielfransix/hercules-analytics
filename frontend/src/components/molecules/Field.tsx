import { Info } from "lucide-react";
import { Tooltip } from "../atoms/Tooltip";
import type { ReactNode } from "react";

function Label({ label, info }: { label: string; info?: string }) {
  return <span className="flex items-center gap-1.5">{label}{info && <Tooltip text={info} className="text-muted"><Info size={14} aria-label="More information" role="img" /></Tooltip>}</span>;
}

// For controls that are not a single native input (comboboxes), so the label is not a <label> wrapper.
export function FieldGroup({ label, children, className, info }: { label: string; children: ReactNode; className?: string; info?: string }) {
  return <div className={`ha-field ${className ?? ""}`}><Label label={label} info={info} />{children}</div>;
}

export function Field({ label, children, htmlFor, className, info }: {
  label: string; children: ReactNode; htmlFor?: string; className?: string; info?: string;
}) {
  return <label htmlFor={htmlFor} className={`ha-field ${className ?? ""}`}><Label label={label} info={info} />{children}</label>;
}
