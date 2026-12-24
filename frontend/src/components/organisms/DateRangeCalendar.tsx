import { useId, useLayoutEffect, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";
import { Button } from "../atoms/Button";
import { CalendarPicker } from "../molecules/CalendarPicker";
import "./date-range-calendar.css";

type DateRangeCalendarProps = {
  start: string;
  end: string;
  zone?: string;
  onApply: (start: string, end: string) => void;
  onCancel: () => void;
};

const dateLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function formattedDate(value: string) {
  return value ? dateLabel.format(new Date(value + "T00:00:00Z")) : "Select date";
}

export function DateRangeCalendar({ start, end, zone, onApply, onCancel }: DateRangeCalendarProps) {
  const [from, setFrom] = useState(start);
  const [through, setThrough] = useState(end);
  const [endpoint, setEndpoint] = useState<"start" | "end">("start");
  const [anchor, setAnchor] = useState(start || end);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const canApply = Boolean(from && through && from <= through);

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} className="date-range-dialog" aria-labelledby={title} onCancel={(event) => {
      event.preventDefault();
      onCancel();
    }}>
      <form className="date-range-form" onSubmit={(event) => {
        event.preventDefault();
        if (canApply) onApply(from, through);
      }}>
        <h2 id={title}>Custom date range</h2>
        <div className="date-range-endpoints" role="group" aria-label="Date range endpoints">
          {(["start", "end"] as const).map((field) => {
            const label = field === "start" ? "Start date" : "End date";
            const date = field === "start" ? from : through;
            return (
              <div key={field} className="date-range-field">
                <span>{label}</span>
                <button
                  type="button"
                  aria-label={`${label}: ${formattedDate(date)}`}
                  aria-pressed={endpoint === field}
                  onClick={() => {
                    setEndpoint(field);
                    setAnchor(date || from || through);
                  }}
                >
                  <span>{formattedDate(date)}</span>
                  <CalendarDays size={16} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
        <CalendarPicker key={anchor} anchorDate={anchor} start={from} end={through} minDate={endpoint === "end" ? from : undefined} onSelect={(date) => {
          if (endpoint === "end") {
            setThrough(date);
          } else {
            setFrom(date);
            if (date > through) setThrough("");
            setEndpoint("end");
          }
        }} />
        <div className="date-range-actions">
          {zone && <p>{zone}</p>}
          <Button variant="primary" type="submit" disabled={!canApply}>Apply date range</Button>
          <Button variant="quiet" type="button" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </dialog>
  );
}
