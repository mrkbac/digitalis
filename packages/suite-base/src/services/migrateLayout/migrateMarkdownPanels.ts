// SPDX-License-Identifier: MPL-2.0

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import { replacePanel } from "@digitalis/suite-base/util/layoutTree";
import { getAllPanelIds, mapLayoutTrees } from "@digitalis/suite-base/util/tabLayout";

/**
 * Opens Foxglove's Markdown panels as Notes, which has the same settings. Panels that show Markdown
 * from messages stay as they are: Notes can't do that.
 */
export function migrateMarkdownPanels(data: LayoutData): LayoutData {
  let result = data;
  // A panel that was never set up may have no config
  const usedIds = new Set([...Object.keys(data.configById), ...getAllPanelIds(data)]);
  for (const id of [...usedIds]) {
    const config = data.configById[id];
    if (getPanelTypeFromId(id) !== "Markdown" || config?.renderMode === "message") {
      continue;
    }
    // The same new id on every load of a layout that isn't saved again
    let newId = id.replace("Markdown", "Notes");
    while (usedIds.has(newId)) {
      newId += "_";
    }
    usedIds.add(newId);
    const configById = { ...result.configById, [newId]: { markdown: "", ...config } };
    delete configById[id];
    result = mapLayoutTrees({ ...result, configById }, (tree) => replacePanel(tree, id, newId));
  }
  return result;
}
