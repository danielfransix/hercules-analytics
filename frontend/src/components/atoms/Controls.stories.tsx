import type { Meta, StoryObj } from "@storybook/react-vite";
import { ArrowUpRight, Plus, RefreshCw } from "lucide-react";
import { Button } from "./Button";
import { Input } from "./Input";

const meta = { title: "Atoms/Buttons and inputs" } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Buttons: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="primary">Apply</Button>
      <Button><RefreshCw size={15} aria-hidden="true" />Refresh data</Button>
      <Button variant="quiet">Show more</Button>
      <Button variant="danger">Remove account</Button>
      <Button disabled>Save</Button>
    </div>
  ),
};

// Hover each: borderless text buttons widen the icon gap; bordered and filled buttons change border or fill instead.
export const HoverVariants: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-6">
      <Button variant="quiet"><Plus size={14} aria-hidden="true" />Text button, icon left</Button>
      <Button variant="quiet">Text button, icon right<ArrowUpRight size={13} aria-hidden="true" /></Button>
      <Button><Plus size={14} aria-hidden="true" />Bordered button</Button>
      <Button variant="primary">Filled button</Button>
    </div>
  ),
};

export const Inputs: Story = {
  render: () => (
    <div className="flex flex-wrap gap-3">
      <Input aria-label="Account nickname" placeholder="Account nickname" />
      <Input type="number" aria-label="Starting balance" defaultValue="10000" />
      <Input aria-label="Account ID" value="7000000000" disabled />
    </div>
  ),
};
