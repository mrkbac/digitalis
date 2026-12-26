// SPDX-License-Identifier: MPL-2.0

import { create } from "zustand";

/**
 * The panel a narrow window shows, which the selection doesn't tell: it's empty after a reload and
 * after the settings sidebar closes. Undefined while panels are tiled.
 */
export const useShownPanelStore = create<{ shownPanelId: string | undefined }>(() => ({
  shownPanelId: undefined,
}));
