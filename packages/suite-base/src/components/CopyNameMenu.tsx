// SPDX-License-Identifier: MPL-2.0

import { useCallback } from "react";

import {
  PanelContextMenu,
  type PanelContextMenuItem,
} from "@digitalis/suite-base/components/PanelContextMenu";
import clipboard from "@digitalis/suite-base/util/clipboard";
import type { ContextPress } from "@digitalis/suite-base/util/listenForContextPress";

/**
 * Context menu that copies the name of the pressed row: the `data-copy-name` of the pressed
 * element or its closest parent that has one.
 */
export function CopyNameMenu({ label }: { label: string }): React.JSX.Element {
  const getItems = useCallback(
    ({ target }: ContextPress): PanelContextMenuItem[] => {
      const name = target?.closest<HTMLElement>("[data-copy-name]")?.dataset.copyName;
      if (name == undefined) {
        return [];
      }
      return [
        {
          type: "item",
          label,
          onclick: () => {
            clipboard.copy(name).catch((err: unknown) => {
              console.error(err);
            });
          },
        },
      ];
    },
    [label],
  );
  return <PanelContextMenu getItems={getItems} />;
}
