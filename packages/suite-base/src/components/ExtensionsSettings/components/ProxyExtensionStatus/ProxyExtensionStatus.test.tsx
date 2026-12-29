// SPDX-License-Identifier: MPL-2.0

/**
 * @vitest-environment jsdom
 * @vitest-environment-options {"url": "https://digitalis.marko.im/"}
 */

import { act, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import {
  canInstallProxyExtension,
  checkProxyExtension,
  relayedUrls,
} from "@digitalis/suite-base/players/proxyExtension";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { ProxyExtensionStatus } from "./ProxyExtensionStatus";

vi.mock("@digitalis/suite-base/players/proxyExtension", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  canInstallProxyExtension: vi.fn(),
  checkProxyExtension: vi.fn(),
}));

async function renderStatus() {
  await act(async () => {
    render(
      <ThemeProvider isDark={false}>
        <ProxyExtensionStatus />
      </ThemeProvider>,
    );
  });
}

describe("ProxyExtensionStatus", () => {
  beforeEach(() => {
    vi.mocked(canInstallProxyExtension).mockReturnValue(true);
  });
  afterEach(() => {
    act(() => {
      relayedUrls.setState([], true);
    });
  });

  it("offers the store when the extension is missing, and notices it later", async () => {
    vi.mocked(checkProxyExtension).mockResolvedValue("notFound");
    await renderStatus();
    expect(screen.getByText("Not installed")).toBeVisible();
    expect(screen.getByRole("link", { name: "Open in Chrome Web Store" })).toHaveAttribute(
      "href",
      "https://chromewebstore.google.com/detail/phikmadelohahpnmmnplakgpiinnmboo",
    );
    expect(screen.getByRole("button", { name: "Reload page" })).toBeVisible();

    vi.mocked(checkProxyExtension).mockResolvedValue("working");
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(screen.getByText("Installed and working")).toBeVisible();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("names the robot it is connected to", async () => {
    vi.mocked(checkProxyExtension).mockResolvedValue("working");
    await renderStatus();
    act(() => {
      relayedUrls.setState(["ws://robot.example:8765/path"], true);
    });
    expect(screen.getByText("In use for robot.example:8765.")).toBeVisible();
  });

  it("warns about two copies", async () => {
    vi.mocked(checkProxyExtension).mockResolvedValue("duplicate");
    await renderStatus();
    expect(screen.getByText("Installed twice")).toBeVisible();
  });

  it("offers nothing to install where the store can't", async () => {
    vi.mocked(canInstallProxyExtension).mockReturnValue(false);
    vi.mocked(checkProxyExtension).mockResolvedValue("notFound");
    await renderStatus();
    expect(screen.getByText("Not available in this browser")).toBeVisible();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
