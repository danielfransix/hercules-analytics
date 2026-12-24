import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { useState } from "react";
import { CollapsibleSection } from "./CollapsibleSection";

const meta = { title: "Molecules/CollapsibleSection", component: CollapsibleSection } satisfies Meta<typeof CollapsibleSection>;
export default meta;

export const Collapsed: StoryObj<typeof meta> = {
  args: { scope: "story", id: "lifecycle", title: "Order lifecycle", description: "Confirmed broker events · UTC", children: <p>Section content.</p> },
};

function RecordNavigation() {
  const [record, setRecord] = useState("First record");
  return <>
    <button type="button" onClick={() => setRecord("Second record")}>Next record</button>
    <div key={record}>
      <CollapsibleSection scope="section-story" id="lifecycle" title="Order lifecycle" description="Confirmed broker events">
        <p>{record}</p>
      </CollapsibleSection>
      <CollapsibleSection scope="section-story" id="related" title="Related records" description="Broker data">
        <p>Related orders</p>
      </CollapsibleSection>
    </div>
  </>;
}

export const RememberAcrossRecords: StoryObj<typeof meta> = {
  args: Collapsed.args,
  render: () => <RecordNavigation />,
  beforeEach: () => {
    const key = "hercules-analytics-sections:section-story";
    localStorage.removeItem(key);
    return () => localStorage.removeItem(key);
  },
  play: async ({ canvas, userEvent }) => {
    const title = canvas.getByText("Order lifecycle");
    await expect(canvas.queryByText("Confirmed broker events")).toBeNull();
    await userEvent.click(title);
    await expect(await canvas.findByText("Confirmed broker events")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Next record" }));
    await expect(canvas.getByText("Second record")).toBeVisible();
    await expect(canvas.queryByText("Broker data")).toBeNull();
  },
};
