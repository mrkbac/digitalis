// SPDX-License-Identifier: MPL-2.0

import { useCallback, useMemo } from "react";

import { panelTitle } from "@digitalis/suite-base/components/PanelLayout";
import { panelIdsByTopic, usePanelTopicsStore } from "@digitalis/suite-base/components/panelTopics";
import {
  LayoutState,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";

/** The titles of the panels that read each topic, such as "3D, Plot". */
export function usePanelNamesByTopic(): ReadonlyMap<string, string> {
  const readers = usePanelTopicsStore((state) => state.readers);
  const panelCatalog = usePanelCatalog();
  const idsByTopic = useMemo(() => panelIdsByTopic(readers), [readers]);
  // As text, so that the list doesn't render again with each other change to a panel's settings
  const titles = useCurrentLayoutSelector(
    useCallback(
      (state: LayoutState) => {
        const configById = state.selectedLayout?.data?.configById;
        const ids = new Set([...readers.values()].map(({ panelId }) => panelId));
        return JSON.stringify(
          [...ids].map((id) => [
            id,
            panelTitle(id, configById?.[id]?.[PANEL_TITLE_CONFIG_KEY], panelCatalog),
          ]),
        );
      },
      [panelCatalog, readers],
    ),
  );
  return useMemo(() => {
    const titleById = new Map(JSON.parse(titles ?? "[]") as [string, string][]);
    return new Map(
      [...idsByTopic].map(([topic, ids]) => [
        topic,
        [...new Set([...ids].map((id) => titleById.get(id) ?? id))].sort().join(", "),
      ]),
    );
  }, [idsByTopic, titles]);
}
