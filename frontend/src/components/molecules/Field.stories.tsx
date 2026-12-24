import type { Meta, StoryObj } from "@storybook/react-vite";
import { Input } from "../atoms/Input";
import { Field } from "./Field";

const meta = { title: "Molecules/Field" } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithInfo: Story = {
  render: () => <Field label="Terminal executable" info="Select terminal64.exe from your MT5 installation, usually in Program Files." className="w-96">
    <Input placeholder="Enter the path to terminal64.exe" />
  </Field>,
};
