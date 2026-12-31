/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { getSettingsView, restoreScroll } from "./settingsView";

describe("getSettingsView", () => {
  it("forgets the panels shown longest ago", () => {
    const first = getSettingsView("first");
    const second = getSettingsView("second");
    for (let i = 0; i < 98; i++) {
      getSettingsView(`other ${i}`);
    }
    expect(getSettingsView("first")).toBe(first);
    getSettingsView("one more");
    expect(getSettingsView("first")).toBe(first);
    expect(getSettingsView("second")).not.toBe(second);
  });
});

describe("restoreScroll", () => {
  let resized: () => void;
  let maxScroll: number;

  function setup() {
    const scroller = document.createElement("div");
    let scrollTop = 0;
    Object.defineProperty(scroller, "scrollTop", {
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.min(value, maxScroll);
      },
    });
    const view = { ...getSettingsView("scroll"), scrollTop: 500 };
    return { scroller, restoring: restoreScroll(view, scroller, document.createElement("div")) };
  }

  beforeEach(() => {
    maxScroll = 0;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        public constructor(callback: () => void) {
          resized = callback;
        }
        public observe() {}
        public disconnect() {
          resized = () => {};
        }
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("waits for content that fills up late, then lets go", () => {
    const { scroller, restoring } = setup();
    maxScroll = 200;
    resized();
    expect(restoring.isPending()).toBe(true);
    maxScroll = 900;
    resized();
    expect(scroller.scrollTop).toBe(500);
    expect(restoring.isPending()).toBe(false);

    scroller.scrollTop = 0;
    resized();
    expect(scroller.scrollTop).toBe(0);
  });

  it("leaves the user alone once they scroll", () => {
    const { scroller, restoring } = setup();
    scroller.dispatchEvent(new Event("wheel"));
    maxScroll = 900;
    resized();
    expect(scroller.scrollTop).toBe(0);
    expect(restoring.isPending()).toBe(false);
  });
});
