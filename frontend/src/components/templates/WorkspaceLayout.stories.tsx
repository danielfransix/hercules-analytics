import type { Meta, StoryObj } from "@storybook/react-vite";
import { Activity } from "lucide-react";
import { WorkspaceLayout } from "./WorkspaceLayout";

const meta = { title: "Templates/Workspace", component: WorkspaceLayout, parameters: { layout: "fullscreen" } } satisfies Meta<typeof WorkspaceLayout>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    skipToContent: true,
    sidebar: <aside className="sidebar" aria-label="Workspace"><span className="brand-icon"><Activity size={20} aria-hidden="true" /></span></aside>,
    children: <><header className="scope-bar">Account scope</header><main id="main-content" className="workspace-content">Page content</main></>,
  },
};
