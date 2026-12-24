import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, userEvent } from "storybook/test";
import { useState } from "react";
import { Dropdown, type DropdownProps } from "./Dropdown";

function InteractiveDropdown(props: DropdownProps) {
  const [value, setValue] = useState(props.value);
  return <Dropdown {...props} value={value} onValueChange={setValue} />;
}

const meta = {
  title: "Atoms/Dropdown",
  component: Dropdown,
  args: {
    label: "Theme",
    value: "system",
    options: [{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }],
    onValueChange: () => {},
    className: "w-64",
  },
  render: (args) => <InteractiveDropdown key={args.value} {...args} />,
} satisfies Meta<typeof Dropdown>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Outlined: Story = {};
export const Heading: Story = { args: { variant: "heading" } };
export const Disabled: Story = { args: { disabled: true } };
export const LongAccountName: Story = {
  args: {
    label: "Account", value: "demo", className: "w-52",
    options: [{ value: "demo", label: "Synthetic-Demo-A · 7000000000" }, { value: "live", label: "Primary account · 7000000001" }],
  },
  play: async ({ canvas }) => {
    const trigger = canvas.getByRole("button", { name: "Account" });
    const value = trigger.querySelector<HTMLElement>(".ha-dropdown-value")!;
    await expect(value).toHaveStyle({ textOverflow: "ellipsis" });
    await expect(value.scrollWidth).toBeGreaterThan(value.clientWidth);
    await expect(trigger).toHaveAttribute("title", "Synthetic-Demo-A · 7000000000");
  },
};

export const OpenMenu: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Theme" }));
    const menu = screen.getByRole("listbox", { name: "Theme" });
    await expect(menu).toBeVisible();
    await expect(menu.closest("[popover]")).toHaveClass("ha-dropdown-menu");
    await expect(menu.closest("[popover]")).toHaveStyle({ borderRadius: "10px" });
  },
};

export const KeyboardSelection: Story = {
  play: async ({ canvas }) => {
    const dropdown = canvas.getByRole("button", { name: "Theme" });
    dropdown.focus();
    await userEvent.keyboard("{Enter}");
    await expect(screen.getByRole("listbox", { name: "Theme" })).toBeVisible();
    await expect(screen.getByRole("combobox", { name: "Search theme" })).toHaveFocus();
    await userEvent.keyboard("{End}{Enter}");
    await expect(dropdown).toHaveTextContent("Dark");
    await expect(dropdown).toHaveFocus();
  },
};

export const SearchSelection: Story = {
  args: {
    options: [
      { value: "system", label: "System" },
      { value: "unavailable", label: "Dark unavailable", disabled: true },
      { value: "dark", label: "Dark mode" },
    ],
  },
  play: async ({ canvas }) => {
    const dropdown = canvas.getByRole("button", { name: "Theme" });
    await userEvent.click(dropdown);
    const search = await screen.findByRole("combobox", { name: "Search theme" });
    await userEvent.type(search, "missing");
    await expect(screen.getByRole("status")).toHaveTextContent("No matches");
    await userEvent.clear(search);
    await userEvent.type(search, "MODE dark");
    await expect(screen.queryByRole("option", { name: "System" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await expect(dropdown).toHaveTextContent("Dark mode");
    await expect(dropdown).toHaveFocus();
  },
};
