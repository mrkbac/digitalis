// SPDX-License-Identifier: MPL-2.0

import { create } from "zustand";

/**
 * What the agent is doing, for the sidebar tab: it keeps working while another tab shows. `draft`
 * is text another part of the app puts in the chat's input, such as a panel's "Ask the agent".
 * `focusRequest` counts the "focus the question box" shortcut presses: each one focuses it.
 */
export const useAgentStatus = create<{
  status: "idle" | "working" | "waiting";
  draft?: string;
  focusRequest: number;
}>()(() => ({ status: "idle", focusRequest: 0 }));
