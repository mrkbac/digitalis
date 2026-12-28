// SPDX-License-Identifier: MPL-2.0

import type { TFunction } from "i18next";

import { type PanelButton, panelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import { firstBindingLabel } from "@digitalis/suite-base/util/keyboardShortcuts";

import type { Command } from "./commands";

/** The panel's own button with this name, unless it is disabled or not shown right now. */
function findButton(panelId: string, name: string): HTMLButtonElement | undefined {
  const root = document.querySelector(`[data-panel-id=${JSON.stringify(panelId)}]`);
  return Array.from(root?.querySelectorAll("button") ?? []).find(
    (element) =>
      (element.getAttribute("aria-label") ?? element.textContent) === name &&
      !element.disabled &&
      // Not of a panel inside this one (Tab and Stack panels)
      element.closest("[data-panel-id]") === root,
  );
}

/**
 * Commands that press the buttons in a panel's toolbar and floating bar. They come from the panel's
 * button declarations, so a new button is in the palette without doing anything for it. Buttons in
 * the content (e.g. of a row) are left out: they need a spot.
 */
export function panelButtonCommands(
  panelId: string,
  buttons: readonly PanelButton[],
  t: TFunction<"panelButtons">,
  onPressed: () => void,
): Command[] {
  return buttons.flatMap((button): Command[] => {
    const name = panelButtonTitle(button, t);
    if (
      (button.placement !== "toolbar" && button.placement !== "overlay") ||
      findButton(panelId, name) == undefined
    ) {
      return [];
    }
    return [
      {
        id: `panel.button.${button.id}`,
        title: t(`${button.id}.title`),
        keywords: button.keywords,
        shortcut: button.shortcut && firstBindingLabel(button.shortcut),
        run: () => {
          // Looked up again: the panel may have drawn a new one since
          findButton(panelId, name)?.click();
          onPressed();
        },
      },
    ];
  });
}
