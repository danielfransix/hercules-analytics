import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent } from "storybook/test";
import { useState } from "react";
import { Input } from "../atoms/Input";
import { Field } from "./Field";
import { Metric } from "./Metric";
import { SegmentedControl } from "./SegmentedControl";

const meta = { title: "Molecules/Shared patterns" } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const activityTabs = [
  { value: "closed", label: "Closed positions" },
  { value: "open", label: "Open positions" },
  { value: "orders", label: "Orders" },
  { value: "deals", label: "Deals" },
  { value: "daily", label: "Daily" },
  { value: "monthly", label: "Monthly" },
] as const;

function ActivityTabs() {
  const [active, setActive] = useState<(typeof activityTabs)[number]["value"]>("open");
  return <SegmentedControl label="Trading activity" items={activityTabs} value={active} onValueChange={setActive} />;
}

export const TradingActivityTabs: Story = {
  render: () => <ActivityTabs />,
  play: async ({ canvas }) => {
    const open = canvas.getByRole("button", { name: "Open positions" });
    const orders = canvas.getByRole("button", { name: "Orders" });
    await expect(open).toHaveAttribute("aria-pressed", "true");
    await expect(orders).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(orders);
    await expect(orders).toHaveAttribute("aria-pressed", "true");
    await expect(open).toHaveAttribute("aria-pressed", "false");
  },
};

export const LabeledField: Story = { render: () => <Field label="Account nickname" className="w-64"><Input placeholder="For example, Demo" /></Field> };

export const SummaryMetrics: Story = {
  render: () => (
    <dl className="grid max-w-3xl gap-3 sm:grid-cols-3">
      <Metric label="Net P&L" value="+$94.75" tone="positive" caption="Booked trading result" />
      <Metric label="Max drawdown" value="Unavailable" help="Largest peak-to-trough decline." />
      <Metric label="Closed positions" value="2" caption="1 winner · 50% win rate" />
    </dl>
  ),
};
