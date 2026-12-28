// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import { ownFileUrl, watchPageStyleSheets } from "./pageStyleSheets";

function addStyleSheet(href: string): { setSheet: (sheet: unknown) => void } {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  let sheet: unknown = null;
  Object.defineProperty(link, "sheet", { get: () => sheet });
  document.head.append(link);
  return {
    setSheet: (value) => {
      sheet = value;
    },
  };
}

function setReadyState(value: DocumentReadyState): void {
  vi.spyOn(document, "readyState", "get").mockReturnValue(value);
}

const LOADED = { cssRules: [{}] };
const EMPTY = { cssRules: [] };

describe("watchPageStyleSheets", () => {
  afterEach(() => {
    document.head.replaceChildren();
    vi.restoreAllMocks();
  });

  it("waits for a style sheet that is still loading", () => {
    setReadyState("interactive");
    const main = addStyleSheet("/main.css");
    const onMissing = vi.fn();

    watchPageStyleSheets(onMissing);
    expect(onMissing).not.toHaveBeenCalled();

    main.setSheet(LOADED);
    window.dispatchEvent(new Event("load"));
    expect(onMissing).not.toHaveBeenCalled();
  });

  it("reports one that failed", () => {
    setReadyState("interactive");
    addStyleSheet("/gone.css");
    addStyleSheet("/refused.css").setSheet(EMPTY);
    const onMissing = vi.fn();

    watchPageStyleSheets(onMissing);
    window.dispatchEvent(new Event("load"));

    expect(onMissing.mock.calls).toEqual([
      [`${location.origin}/gone.css`],
      [`${location.origin}/refused.css`],
    ]);
  });

  it("checks right away once the page has loaded", () => {
    setReadyState("complete");
    addStyleSheet("/gone.css");
    const onMissing = vi.fn();

    watchPageStyleSheets(onMissing);

    expect(onMissing).toHaveBeenCalledTimes(1);
  });

  it("ignores a browser extension's style sheet and ones added later", () => {
    setReadyState("interactive");
    addStyleSheet("chrome-extension://abc/style.css");
    const onMissing = vi.fn();

    watchPageStyleSheets(onMissing);
    addStyleSheet("/lazy.css");
    window.dispatchEvent(new Event("load"));

    expect(onMissing).not.toHaveBeenCalled();
  });
});

describe("ownFileUrl", () => {
  it("knows the app's own scripts and nothing else", () => {
    const script = document.createElement("script");
    expect(ownFileUrl(script)).toBeUndefined();
    script.src = "/main.js";
    expect(ownFileUrl(script)).toBe(`${location.origin}/main.js`);
    script.src = "https://example.com/main.js";
    expect(ownFileUrl(script)).toBeUndefined();
    expect(ownFileUrl(window)).toBeUndefined();
  });
});
