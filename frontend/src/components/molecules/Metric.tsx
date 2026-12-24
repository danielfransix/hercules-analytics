import { Tooltip } from "../atoms/Tooltip";
import { Info } from "lucide-react";
import type { ReactNode } from "react";

const toneClass = {
  neutral: "",
  positive: "text-[var(--analytics-success)]",
  negative: "text-danger",
};

export function Metric({ label, value, caption, tone = "neutral", help, className }: {
  label: string; value: ReactNode; caption?: ReactNode; tone?: keyof typeof toneClass; help?: string; className?: string;
}) {
  return (
    <div className={`grid min-w-0 content-start gap-2 rounded-[10px] bg-inset px-4 py-5 ${className ?? ""}`}>
      <dt className="text-[13px] font-semibold text-muted">
        {label}{help && <span className="ml-1.5 inline-flex align-middle"><Tooltip text={help} className="text-muted"><Info size={14} aria-label="More information" role="img" /></Tooltip></span>}
      </dt>
      <dd className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={`text-[28px] whitespace-nowrap leading-8 font-bold tabular-nums tracking-tight ${toneClass[tone]}`}>{value}</span>
        {caption && <span className="text-xs text-muted">({caption})</span>}
      </dd>
    </div>
  );
}
