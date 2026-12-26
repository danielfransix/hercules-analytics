import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { useState } from "react";
import { RichNoteEditor } from "./RichNoteEditor";

function EditingExample() {
  const [value, setValue] = useState("Review entry");
  return <>
    <RichNoteEditor value={value} onChange={setValue} />
    <output aria-label="Saved Markdown">{value}</output>
  </>;
}

const meta = { title: "Molecules/RichNoteEditor", component: RichNoteEditor } satisfies Meta<typeof RichNoteEditor>;
export default meta;

export const Formatting: StoryObj<typeof meta> = {
  args: { value: "", onChange: () => {} },
  render: () => <EditingExample />,
  play: async ({ canvas, userEvent }) => {
    const textbox = canvas.getByRole("textbox", { name: "Note" });
    const bold = canvas.getByRole("button", { name: "Bold" });
    const ordered = canvas.getByRole("button", { name: "Numbered list" });
    const output = canvas.getByLabelText("Saved Markdown");

    textbox.focus();
    const selection = textbox.ownerDocument.getSelection()!;
    selection.selectAllChildren(textbox.firstElementChild ?? textbox);

    await userEvent.click(bold);
    await expect(output).toHaveTextContent("**Review entry**");
    await expect(textbox).toHaveFocus();
    await expect(bold).toHaveAttribute("aria-pressed", "true");

    bold.focus();
    await userEvent.keyboard("{End}");
    await expect(ordered).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(output).toHaveTextContent("1. **Review entry**");
  },
};
