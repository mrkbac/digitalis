// SPDX-License-Identifier: MPL-2.0

import { createContext } from "react";

/**
 * Set for a panel embedded outside a layout, e.g. the panel guide's live demo: its settings sit
 * beside it rather than in the sidebar, and layout actions (split, change, remove) don't apply.
 */
export type EmbeddedPanel = {
  /** The settings button shows or hides the panel's own settings. */
  toggleSettings: () => void;
};

export const EmbeddedPanelContext = createContext<EmbeddedPanel | undefined>(undefined);
