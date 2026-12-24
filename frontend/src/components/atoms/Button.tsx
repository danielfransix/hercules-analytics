import type { ComponentProps } from "react";

type ButtonProps = ComponentProps<"button"> & {
  variant?: "secondary" | "primary" | "quiet" | "danger" | "icon";
};

const styles = {
  secondary: "ha-button",
  primary: "ha-button ha-primary",
  quiet: "ha-link",
  danger: "ha-link text-danger!",
  icon: "ha-icon-button",
};

export function Button({ variant = "secondary", type = "button", className, ...props }: ButtonProps) {
  return <button type={type} className={`${styles[variant]} ${className ?? ""}`} {...props} />;
}
