import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import "./calendar-picker.css";

type CalendarPickerProps = {
  anchorDate: string;
  start?: string;
  end?: string;
  minDate?: string;
  onSelect: (date: string) => void;
};

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const monthLabel = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" });
const localDay = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" });

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number) {
  const result = new Date(date);
  result.setUTCDate(date.getUTCDate() + days);
  return result;
}

function addMonths(date: Date, months: number) {
  const result = new Date(date);
  result.setUTCMonth(date.getUTCMonth() + months, 1);
  const endOfMonth = new Date(result);
  endOfMonth.setUTCMonth(result.getUTCMonth() + 1, 0);
  result.setUTCDate(Math.min(date.getUTCDate(), endOfMonth.getUTCDate()));
  return result;
}

export function CalendarPicker({ anchorDate, start, end, minDate, onSelect }: CalendarPickerProps) {
  const today = localDay.format(new Date());
  const [cursor, setCursor] = useState(anchorDate || today);
  const calendar = useRef<HTMLDivElement>(null);
  const focusDay = useRef(false);
  const current = new Date(cursor + "T00:00:00Z");
  const month = monthLabel.format(current);
  const monthStart = addDays(current, 1 - current.getUTCDate());
  const first = addDays(monthStart, -((monthStart.getUTCDay() + 6) % 7));

  useLayoutEffect(() => {
    if (!focusDay.current) return;
    focusDay.current = false;
    calendar.current?.querySelector<HTMLButtonElement>(`[data-date="${cursor}"]`)?.focus();
  }, [cursor]);

  function moveTo(date: Date, focus = false) {
    // Scope dates use four-digit years accepted by the local API.
    if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return;
    const next = dateKey(date);
    if (next === cursor) {
      if (focus) calendar.current?.querySelector<HTMLButtonElement>(`[data-date="${cursor}"]`)?.focus();
      return;
    }
    focusDay.current = focus;
    setCursor(next);
  }

  function navigateGrid(event: KeyboardEvent<HTMLDivElement>) {
    const weekday = (current.getUTCDay() + 6) % 7;
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday };
    const offset = offsets[event.key];
    const next = offset !== undefined
      ? addDays(current, offset)
      : event.key === "PageUp" || event.key === "PageDown"
        ? addMonths(current, (event.key === "PageUp" ? -1 : 1) * (event.shiftKey ? 12 : 1))
        : undefined;
    if (!next) return;
    event.preventDefault();
    moveTo(next, true);
  }

  return (
    <div className="calendar-picker" ref={calendar}>
      <div className="calendar-picker-header">
        <strong aria-live="polite">{month}</strong>
        <div className="calendar-picker-nav">
          <button type="button" aria-label="Previous month" disabled={cursor.startsWith("0001-01")} onClick={() => moveTo(addMonths(current, -1))}><ChevronLeft size={17} aria-hidden="true" /></button>
          <button type="button" aria-label="Next month" disabled={cursor.startsWith("9999-12")} onClick={() => moveTo(addMonths(current, 1))}><ChevronRight size={17} aria-hidden="true" /></button>
        </div>
      </div>
      <div className="calendar-picker-grid" role="grid" aria-label={month} aria-multiselectable="true" onKeyDown={navigateGrid}>
        <div className="calendar-picker-row" role="row">
          {weekdays.map((day) => <span key={day} role="columnheader">{day}</span>)}
        </div>
        {Array.from({ length: 6 }, (_, week) => (
          <div key={week} className="calendar-picker-row" role="row">
            {Array.from({ length: 7 }, (_, weekday) => {
              const date = addDays(first, week * 7 + weekday);
              const value = dateKey(date);
              const endpoint = value === start || value === end;
              const inRange = Boolean(start && end && value > start && value < end);
              const unavailable = date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999 || Boolean(minDate && value < minDate);
              return (
                <div key={week * 7 + weekday} role="gridcell" aria-selected={endpoint || inRange}>
                  <button
                    type="button"
                    className="calendar-picker-day"
                    data-date={value}
                    data-endpoint={endpoint || undefined}
                    data-in-range={inRange || undefined}
                    data-outside={date.getUTCMonth() !== current.getUTCMonth() || undefined}
                    aria-label={dayLabel.format(date)}
                    aria-current={value === today ? "date" : undefined}
                    aria-disabled={unavailable || undefined}
                    tabIndex={value === cursor ? 0 : -1}
                    onClick={() => {
                      if (unavailable) return;
                      moveTo(date, true);
                      onSelect(value);
                    }}
                  >
                    {date.getUTCDate()}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
