import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor } from "storybook/test";
import { useState } from "react";
import { ScrollTable } from "./ScrollTable";

function ResizableTable() {
  const [wide, setWide] = useState(true);
  return <div style={{ width: wide ? 320 : 640 }}>
    <button type="button" onClick={() => setWide(!wide)}>Toggle overflow</button>
    <ScrollTable>
      <table style={{ width: 560 }}>
        <thead><tr><th scope="col">Symbol</th><th scope="col">Volume</th></tr></thead>
        <tbody><tr><td>EURUSD</td><td>0.05</td></tr></tbody>
      </table>
    </ScrollTable>
  </div>;
}

const meta = { title: "Molecules/ScrollTable", component: ScrollTable } satisfies Meta<typeof ScrollTable>;
export default meta;

export const SynchronizedBars: StoryObj<typeof meta> = {
  args: { children: null },
  render: () => <ResizableTable />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const body = await canvas.findByRole("group", { name: "Scrollable table" });
    const top = canvasElement.querySelector<HTMLDivElement>(".ha-scroll-table-top")!;
    await expect(top).toBeVisible();
    await expect(body.scrollWidth).toBeGreaterThan(body.clientWidth);
    await expect(top.scrollWidth).toBe(body.scrollWidth);

    top.scrollLeft = 110;
    await waitFor(() => expect(body.scrollLeft).toBe(110));
    body.scrollLeft = 170;
    await waitFor(() => expect(top.scrollLeft).toBe(170));

    await userEvent.click(canvas.getByRole("button", { name: "Toggle overflow" }));
    await waitFor(() => expect(canvasElement.querySelector(".ha-scroll-table-top")).toBeNull());
    await expect(body).not.toHaveAttribute("tabindex");
  },
};
