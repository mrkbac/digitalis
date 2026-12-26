// SPDX-License-Identifier: MPL-2.0

import { KeyboardShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";

/** Display only: handled by Table, TableCell, PanelContextMenu and the panel's message path drop config. */
export const TABLE_SHORTCUTS = [
  { id: "table.sort", titleKey: "tableSort", keys: [], mouse: [{ action: "click" }] },
  { id: "table.expandCell", titleKey: "tableExpandCell", keys: [], mouse: [{ action: "click" }] },
  {
    id: "table.menu",
    titleKey: "tableMenu",
    keys: [],
    mouse: [{ action: "click", button: "right" }, { action: "long-press" }],
  },
  { id: "table.dropPath", titleKey: "tableDropPath", keys: [], mouse: [{ action: "drop" }] },
] as const satisfies readonly KeyboardShortcut[];
