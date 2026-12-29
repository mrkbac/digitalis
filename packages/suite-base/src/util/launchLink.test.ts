// SPDX-License-Identifier: MPL-2.0

import { guidePageOf, isLink, launchedPage } from "./launchLink";

const appURL = new URL("https://example.com/?ds=old");
const page = (target: string) => launchedPage(target, appURL)!;

describe("launchedPage", () => {
  it("opens a Foxglove-style view link as the app's own page", () => {
    expect(page("https://example.com/org/view?ds=remote-file&time=1").href).toBe(
      "https://example.com/?ds=remote-file&time=1",
    );
  });

  it("keeps other pages and rejects other sites", () => {
    expect(page("https://example.com/docs/plot").href).toBe("https://example.com/docs/plot");
    expect(launchedPage("https://other.example/?ds=x", appURL)).toBeUndefined();
    expect(launchedPage("not a URL", appURL)).toBeUndefined();
    expect(launchedPage("https://example.com/share", appURL)).toBeUndefined();
  });
});

describe("isLink", () => {
  it.each([
    ["https://example.com/", false],
    ["https://example.com/?protocol=bad", false],
    ["https://example.com/?ds=remote-file", true],
    ["https://example.com/#layout=abc", true],
    ["https://example.com/embed", true],
  ])("%s: %s", (url, expected) => {
    expect(isLink(new URL(url), appURL)).toBe(expected);
  });
});

describe("guidePageOf", () => {
  it.each([
    ["https://example.com/docs", ""],
    ["https://example.com/docs/", ""],
    ["https://example.com/docs/index.html", ""],
    ["https://example.com/docs/raw-messages", "raw-messages"],
    ["https://example.com/docs/plot.html", "plot"],
    ["https://example.com/docsomething", undefined],
    ["https://example.com/", undefined],
  ])("%s: %s", (url, expected) => {
    expect(guidePageOf(new URL(url), appURL)).toBe(expected);
  });
});
