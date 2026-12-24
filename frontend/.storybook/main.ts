import { defineMain } from "@storybook/react-vite/node";

export default defineMain({
  framework: "@storybook/react-vite",
  stories: ["../src/**/*.stories.@(ts|tsx)"],
  addons: ["@storybook/addon-docs"],
  storySorts: [{ order: ["Foundations", "Atoms", "Molecules", "Organisms", "Templates", "Pages"] }],
  core: { disableTelemetry: true },
});
