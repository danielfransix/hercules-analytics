import type { ComponentProps } from "react";

export function Input({ className, placeholder, ...props }: ComponentProps<"input">) {
  if (placeholder && (props.type === "time" || props.type === "week")) {
    return (
      <span className="ha-temporal-input" data-empty={props.value === "" || undefined}>
        <input className={`ha-input w-full ${className ?? ""}`} {...props} />
        <span aria-hidden="true">{placeholder}</span>
      </span>
    );
  }
  return <input className={`ha-input ${className ?? ""}`} placeholder={placeholder} {...props} />;
}
