/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { removeStartScreen, takeEarlyClick } from "./startScreen";

describe("takeEarlyClick", () => {
  function show(clicked?: string) {
    document.body.innerHTML = `
      <button id="recordings">Live recordings</button><button id="live">Live</button>
      <button><div id="guide">Guide</div><div>Every panel explained</div></button>
      <div id="start-screen" ${clicked == undefined ? "" : `data-clicked="${clicked}"`}></div>`;
  }

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it.each([
    ["Live", "live"],
    ["Guide", "guide"],
  ])("finds the button for %s, once", (text, id) => {
    show(text);
    removeStartScreen();
    expect(document.getElementById("start-screen")).toBeNull();
    expect(takeEarlyClick()?.id).toBe(id);
    expect(takeEarlyClick()).toBeUndefined();
  });

  it("does nothing without a click or a matching button", () => {
    show();
    expect(takeEarlyClick()).toBeUndefined();
    show("Gone");
    expect(takeEarlyClick()).toBeUndefined();
  });

  it("drops a click when the start page opens much later", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    show("Live");
    removeStartScreen();
    now.mockReturnValue(5000);
    expect(takeEarlyClick()).toBeUndefined();
  });
});
