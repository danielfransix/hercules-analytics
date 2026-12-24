import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { CalendarPicker } from "./CalendarPicker";

const meta = {
  title: "Molecules/Calendar picker",
  component: CalendarPicker,
  args: { anchorDate: "2026-12-16", start: "2026-12-16", end: "2026-12-22" },
  decorators: [(Story) => <div className="max-w-[352px]"><Story /></div>],
  render: function CalendarExample(args) {
    const [end, setEnd] = useState(args.end);
    return <CalendarPicker {...args} end={end} onSelect={setEnd} />;
  },
} satisfies Meta<typeof CalendarPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SelectedRange: Story = { args: { onSelect: () => {} } };
export const EndDate: Story = { args: { onSelect: () => {}, minDate: "2026-12-16" } };
