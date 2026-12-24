import { definePreview } from "@storybook/react-vite";
import "@fontsource-variable/elms-sans/wght.css";
import "../src/styles.css";

export default definePreview({
  tags: ["autodocs"],
  globalTypes: {
    theme: {
      description: "Hercules Analytics color theme",
      toolbar: {
        title: "Theme",
        icon: "paintbrush",
        dynamicTitle: true,
        items: [
          { value: "light", title: "Light" },
          { value: "dark", title: "Dark" },
        ],
      },
    },
  },
  initialGlobals: { theme: "dark" },
  decorators: [
    (Story, { globals }) => {
      document.documentElement.dataset.theme = globals.theme === "light" ? "light" : "dark";
      return <Story />;
    },
  ],
});
