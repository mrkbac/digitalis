// SPDX-License-Identifier: MPL-2.0

/**
 * The start page as plain HTML in index.html, over the app until it has drawn its own. The script
 * there (suite-web/src/startScreen.ts) keeps the text of what was clicked last in data-clicked.
 */
export const START_SCREEN_ID = "start-screen";

/** A click that the app gets to later than this after its first drawing would come as a surprise. */
const MAX_CLICK_AGE_MS = 1000;

let click: { text: string; time: number } | undefined;

/** Whether the page started on a link to a recording or a robot, so panels come next. */
export function startsOnWorkspace(): boolean {
  return document.getElementById(START_SCREEN_ID)?.dataset.page === "workspace";
}

export function removeStartScreen(): void {
  const screen = document.getElementById(START_SCREEN_ID);
  if (screen?.dataset.clicked != undefined) {
    click = { text: screen.dataset.clicked, time: performance.now() };
  }
  screen?.remove();
}

/**
 * The button of the app for what was clicked before the app had loaded, once. The start screen
 * shows the same texts as the app.
 */
export function takeEarlyClick(): HTMLElement | undefined {
  removeStartScreen();
  const taken = click;
  click = undefined;
  if (taken == undefined || performance.now() - taken.time > MAX_CLICK_AGE_MS) {
    return undefined;
  }
  return [...document.querySelectorAll<HTMLElement>("button, button *")].find(
    (element) => element.textContent === taken.text,
  );
}
