import { SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../atoms/Button";
import { Modal } from "./Modal";

/** A Filters button that opens its fields in a side panel instead of expanding the page. */
export function FilterPanel({ label = "Filters", title = "Filters", children }: {
  label?: string; title?: string; children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return <>
    <Button onClick={() => setOpen(true)} aria-haspopup="dialog"><SlidersHorizontal size={15} aria-hidden="true" />{label}</Button>
    {open && <Modal side size="sm" label={title} onClose={close}>
      <div className="grid content-start gap-4 p-6">
        <h2 className="pr-12 text-xl font-semibold">{title}</h2>
        {typeof children === "function" ? children(close) : children}
      </div>
    </Modal>}
  </>;
}
