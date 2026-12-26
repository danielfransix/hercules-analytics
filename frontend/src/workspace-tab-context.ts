import { createContext, useContext } from "react";

export const OpenWorkspaceTabContext = createContext<((href: string) => void) | undefined>(undefined);

export function useOpenWorkspaceTab() {
  return useContext(OpenWorkspaceTabContext);
}
