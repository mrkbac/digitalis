// SPDX-License-Identifier: MPL-2.0

/**
 * @vitest-environment jsdom
 * @vitest-environment-options {"url": "https://digitalis.marko.im/"}
 */

import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import WsMixedContentHelp from "./WsMixedContentHelp";

const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0";

function renderHelp(userAgent: string) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  render(
    <ThemeProvider isDark={false}>
      <WsMixedContentHelp url="ws://robot.example:8765" />
    </ThemeProvider>,
  );
}

describe("WsMixedContentHelp", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("links to the extension in the Chrome Web Store", () => {
    renderHelp(CHROME);
    const link = screen.getByRole("link", { name: "Open in Chrome Web Store" });
    expect(link).toHaveAttribute(
      "href",
      "https://chromewebstore.google.com/detail/phikmadelohahpnmmnplakgpiinnmboo",
    );
    expect(link).toHaveAttribute("target", "_blank");
  });

  it.each([
    ["Firefox", FIREFOX],
    ["Chrome on a phone", ANDROID],
  ])("doesn't offer the extension in %s", (_name, userAgent) => {
    renderHelp(userAgent);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
