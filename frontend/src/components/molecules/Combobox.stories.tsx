import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, userEvent } from "storybook/test";
import { Combobox, type ComboboxOption } from "./Combobox";

const accounts: ComboboxOption[] = [
  { value: "1234567@Deriv-Demo", label: "1234567", description: "Deriv-Demo", badge: "Signed in" },
  { value: "1234501@Tickmill-Demo", label: "1234501", description: "Tickmill-Demo" },
  { value: "778899@Deriv-Live", label: "778899", description: "Deriv-Live" },
  ...Array.from({ length: 40 }, (_, index) => ({ value: `${900000 + index}@Broker-${index % 5}`, label: String(900000 + index), description: `Broker-${index % 5}` })),
];

const meta = { title: "Molecules/Combobox", component: Combobox } satisfies Meta<typeof Combobox>;
export default meta;

export const Accounts: StoryObj<typeof meta> = {
  args: { label: "Account in this terminal", options: accounts, value: "", onValueChange: () => {} },
  render: () => {
    const [value, setValue] = useState("");
    return <div className="w-96"><Combobox label="Account in this terminal" options={accounts} value={value} onValueChange={setValue} placeholder={`Search ${accounts.length} accounts`} /></div>;
  },
};

export const SearchAndReopen: StoryObj<typeof meta> = {
  ...Accounts,
  play: async ({ canvas }) => {
    const field = canvas.getByRole("combobox", { name: "Account in this terminal" });
    await userEvent.click(field);
    await userEvent.type(field, "deriv live");
    await expect(canvas.getAllByRole("option")).toHaveLength(1);
    await userEvent.keyboard("{Enter}");
    await expect(field).toHaveValue("778899");
    await expect(field).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(field);
    await expect(field).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(canvas.getByRole("button", { name: "Show Account in this terminal options" }));
    await userEvent.keyboard("{ArrowDown>20/}");
    const list = canvas.getByRole("listbox");
    await expect(list.scrollTop).toBeGreaterThan(0);
    await userEvent.keyboard("{Enter}");
    await expect(field).toHaveValue("900017");
  },
};
