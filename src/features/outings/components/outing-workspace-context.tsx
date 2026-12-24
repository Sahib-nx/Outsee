"use client";

import * as React from "react";
import type { OutingTabId } from "@/features/outings/tabs";

export interface OutingWorkspaceRefreshApi {
  /** Re-fetch a single section from the lightweight JSON endpoint and update cache. */
  refreshSection: (tab: OutingTabId, opts?: { alsoInvalidate?: OutingTabId[] }) => Promise<void>;
  /** Switch the active outing tab instantaneously from any child component. */
  switchTab: (tab: OutingTabId) => void;
}

const OutingWorkspaceContext = React.createContext<OutingWorkspaceRefreshApi | null>(null);

export const OutingWorkspaceProvider = OutingWorkspaceContext.Provider;

export function useOutingWorkspace(): OutingWorkspaceRefreshApi | null {
  return React.useContext(OutingWorkspaceContext);
}
