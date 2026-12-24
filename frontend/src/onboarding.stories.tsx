import type { Meta, StoryObj } from "@storybook/react-vite";
import { WorkspaceLayout } from "./components/templates/WorkspaceLayout";
import { Onboarding } from "./onboarding";

const meta = { title: "Pages/Connect account", component: Onboarding, parameters: { layout: "fullscreen" } } satisfies Meta<typeof Onboarding>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ManualEntry: Story = {
  args: { search: new URLSearchParams(), onReady: () => {} },
  render: (args) => <WorkspaceLayout sidebar={<aside />}><Onboarding {...args} /></WorkspaceLayout>,
};
