// SPDX-License-Identifier: MPL-2.0

/** The start page as plain HTML in index.html, over the app until it has drawn its own. */
export const START_SCREEN_ID = "start-screen";

export function removeStartScreen(): void {
  document.getElementById(START_SCREEN_ID)?.remove();
}
