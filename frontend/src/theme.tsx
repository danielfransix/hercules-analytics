import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";
const key = "hercules-analytics-theme";
const changed = "hercules-analytics-theme-change";

export function themePreference(): Theme {
  const value = window.localStorage.getItem(key);
  return value === "light" || value === "dark" ? value : "system";
}

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(key, theme);
  window.dispatchEvent(new Event(changed));
}

function subscribe(listener: () => void) {
  function stored(event: StorageEvent) {
    if (event.key !== null && event.key !== key) return;
    document.documentElement.dataset.theme = themePreference();
    listener();
  }
  window.addEventListener(changed, listener);
  window.addEventListener("storage", stored);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener("storage", stored);
  };
}

export function useThemePreference() {
  return useSyncExternalStore(subscribe, themePreference);
}

