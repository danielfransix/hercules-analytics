import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent } from "storybook/test";
import { useState } from "react";
import { Button } from "../atoms/Button";
import { Modal } from "./Modal";

const meta = { title: "Molecules/Modal" } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Demo({ size, children }: { size: "sm" | "lg"; children: React.ReactNode }) {
  const [open, setOpen] = useState(true);
  return <>
    <Button onClick={() => setOpen(true)}>Open modal</Button>
    {open && <Modal size={size} label="Example dialog" onClose={() => setOpen(false)}>{children}</Modal>}
  </>;
}

export const Small: Story = {
  render: () => <Demo size="sm"><div className="grid gap-6 p-8">
    <h3 className="text-2xl font-bold">Deriv Demo</h3>
    <p>Connect a read-only MT5 terminal to import this account's trading history.</p>
    <div className="flex justify-between"><Button variant="danger">Delete account</Button><Button variant="primary">Connect terminal</Button></div>
  </div></Demo>,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("dialog", { name: "Example dialog" })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Close" }));
    await expect(canvas.queryByRole("dialog")).toBeNull();
  },
};

export const Large: Story = {
  render: () => <Demo size="lg"><div className="grid gap-8 p-8">
    <h1 className="text-[32px] font-bold">Connect account</h1>
    <p className="text-muted">Large modals hold full forms and scroll inside the panel.</p>
  </div></Demo>,
};
