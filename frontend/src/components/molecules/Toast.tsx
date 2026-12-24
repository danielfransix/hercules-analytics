import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Button } from "../atoms/Button";

type ToastProps = { message: string; failure?: boolean; onDismiss: () => void; seconds?: number };

// Short-lived notice in the bottom corner. Failures stay a little longer so they can be read.
export function Toast({ message, failure, onDismiss, seconds }: ToastProps) {
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss; // a new callback each render must not restart the timer
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss.current(), (seconds ?? (failure ? 8 : 4)) * 1000);
    return () => window.clearTimeout(timer);
  }, [message, failure, seconds]);
  return createPortal(
    <div className={`ha-toast${failure ? " ha-toast-error" : ""}`} role={failure ? "alert" : "status"}>
      <span>{message}</span>
      <Button variant="icon" className="ha-toast-close" aria-label="Dismiss" onClick={onDismiss}><X size={14} aria-hidden="true" /></Button>
    </div>,
    document.body,
  );
}
