// SPDX-License-Identifier: MPL-2.0

import { create } from "zustand";

/** What the agent is doing, for the sidebar tab: it keeps working while another tab shows. */
export const useAgentStatus = create<{ status: "idle" | "working" | "waiting" }>()(() => ({
  status: "idle",
}));
