import { X } from "lucide-react";
import type { ReactNode } from "react";
import { useEscape } from "../../api";
import { Button } from "../atoms/Button";

type ModalProps = { label: string; onClose: () => void; size?: "sm" | "lg"; side?: boolean; children: ReactNode };

// Shared dialog shell: backdrop, panel, close icon and Escape. Callers supply only the content.
// `side` docks the panel to the right edge with an 8px gap on top, side and bottom, for forms with settings.
export function Modal({ label, onClose, size = "lg", side, children }: ModalProps) {
  useEscape(true, onClose);
  return <div className={`modal-backdrop${side ? " modal-side" : ""}`} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={`modal-panel ${size === "sm" ? "max-w-xl" : ""}`} role="dialog" aria-modal="true" aria-label={label}>
      <Button variant="icon" className="absolute top-6 right-6 z-10" aria-label="Close" onClick={onClose}><X size={18} aria-hidden="true" /></Button>
      {children}
    </div>
  </div>;
}
