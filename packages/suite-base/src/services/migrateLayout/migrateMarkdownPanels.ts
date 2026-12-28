// SPDX-License-Identifier: MPL-2.0

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { PanelConfig } from "@digitalis/suite-base/types/panels";
import { getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import { replacePanel } from "@digitalis/suite-base/util/layoutTree";
import { mapLayoutTrees } from "@digitalis/suite-base/util/tabLayout";

/**
 * Opens Foxglove's Markdown panels as Notes, which has the same settings. Panels that show Markdown
 * from messages stay as they are: Notes can't do that.
 */
export function migrateMarkdownPanels(data: LayoutData): LayoutData {
  let result = data;
  for (const [id, config] of Object.entries(data.configById)) {
    if (
      getPanelTypeFromId(id) !== "Markdown" ||
      (config as PanelConfig | undefined)?.renderMode === "message"
    ) {
      continue;
    }
    // The same new id on every load of a layout that isn't saved again
    const newId = id.replace("Markdown", "Notes");
    const configById = { ...result.configById, [newId]: { markdown: "", ...config } };
    delete configById[id];
    result = mapLayoutTrees({ ...result, configById }, (tree) => replacePanel(tree, id, newId));
  }
  return result;
}
