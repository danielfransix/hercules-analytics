import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
import { useState } from "react";
import { Button } from "../atoms/Button";
import { DateRangeCalendar } from "./DateRangeCalendar";

const meta = {
  title: "Organisms/Date range calendar",
  component: DateRangeCalendar,
  args: {
    start: "2026-12-16",
    end: "2026-12-22",
    zone: "UTC",
    onApply: fn(),
    onCancel: fn(),
  },
  render: function DateRangeExample(args, { parameters }) {
    const [open, setOpen] = useState(parameters.calendarOpen === true);
    const [range, setRange] = useState({ start: args.start, end: args.end });
    return <>
      <Button onClick={() => setOpen(true)}>Choose date range</Button>
      {open && <DateRangeCalendar {...args} {...range} onApply={(start, end) => {
        setRange({ start, end });
        setOpen(false);
        args.onApply(start, end);
      }} onCancel={() => {
        setOpen(false);
        args.onCancel();
      }} />}
    </>;
  },
} satisfies Meta<typeof DateRangeCalendar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const OpenCalendar: Story = {
  parameters: { calendarOpen: true },
};

export const CustomRange: Story = {
  play: async ({ args, canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Choose date range" });
    await userEvent.click(trigger);
    const dialog = canvas.getByRole("dialog", { name: "Custom date range" });
    const calendar = within(dialog);
    const start = calendar.getByRole("button", { name: "Wednesday, December 16, 2026" });
    start.focus();
    await userEvent.keyboard("{ArrowRight}{Enter}");
    await expect(calendar.getByRole("button", { name: "Start date: Dec 17, 2026" })).toBeInTheDocument();
    await expect(start).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{ArrowRight}{Enter}");
    await userEvent.click(calendar.getByRole("button", { name: "Apply date range" }));
    await expect(args.onApply).toHaveBeenCalledWith("2026-12-17", "2026-12-18");
    await expect(trigger).toHaveFocus();
  },
};
