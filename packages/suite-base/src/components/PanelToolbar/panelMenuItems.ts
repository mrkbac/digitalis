// SPDX-License-Identifier: MPL-2.0

import { useContext, useEffect } from "react";

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import PanelContext from "@digitalis/suite-base/components/PanelContext";
import type { PanelContextMenuItem } from "@digitalis/suite-base/components/PanelContextMenu";

/** A panel action in the panel's More menu, so touch reaches what a right-click menu offers. */
export type PanelMenuItem = {
  /** Its declaration (placement "menu"): title, icon and help for the panel guide. */
  button: PanelButton;
  disabled?: boolean;
  onClick: () => void;
};

type GetItems = () => readonly PanelMenuItem[];

// Keyed by panel id: the menu can be portaled out of the panel (the narrow window's bottom bar),
// and extension panels render in their own React root without the panel's context.
const itemsByPanel = new Map<string, GetItems>();

/**
 * Lists the panel's actions in its More menu. `getItems` is called each time the menu opens, so
 * disabled states are current. Panels in their own React root pass an element inside the panel;
 * the extension adapter names its instance there, as a comparison copy shares the outer
 * `data-panel-id`.
 */
export function usePanelMenuItems(getItems: GetItems, element?: HTMLElement): void {
  const contextId = useContext(PanelContext)?.id;
  useEffect(() => {
    const host = element?.closest<HTMLElement>("[data-panel-instance-id], [data-panel-id]");
    const id = contextId ?? host?.dataset.panelInstanceId ?? host?.dataset.panelId;
    if (id == undefined) {
      return;
    }
    itemsByPanel.set(id, getItems);
    return () => {
      if (itemsByPanel.get(id) === getItems) {
        itemsByPanel.delete(id);
      }
    };
  }, [contextId, element, getItems]);
}

/** The More menu items the panel listed, empty if none. */
export function panelMenuItems(panelId: string): readonly PanelMenuItem[] {
  return itemsByPanel.get(panelId)?.() ?? [];
}

/** The same actions as right-click menu items, titled from their declarations. */
export function toContextMenuItems(
  items: readonly PanelMenuItem[],
  title: (button: PanelButton) => string,
): PanelContextMenuItem[] {
  return items.map(({ button, disabled, onClick }) => ({
    type: "item",
    label: title(button),
    disabled,
    onclick: onClick,
  }));
}
