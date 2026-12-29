/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { InstallOffer } from "./InstallOffer";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const MAC_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1";
const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0";

function pretendBrowser(
  userAgent: string,
  more: { maxTouchPoints?: number; standalone?: true } = {},
) {
  vi.stubGlobal("navigator", { userAgent, maxTouchPoints: 0, ...more });
}

function allowInstall() {
  const prompt = vi.fn().mockResolvedValue({ outcome: "dismissed" });
  act(() => {
    window.dispatchEvent(Object.assign(new Event("beforeinstallprompt"), { prompt }));
  });
  return prompt;
}

const offer = () => screen.queryByRole("region", { name: "installTitle" });

describe("InstallOffer", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false }));
    vi.stubGlobal("isSecureContext", true);
  });

  afterEach(() => {
    act(() => {
      window.dispatchEvent(new Event("appinstalled"));
    });
    vi.unstubAllGlobals();
  });

  it("waits until the browser allows it, then installs and doesn't ask again", () => {
    pretendBrowser(CHROME);
    const { unmount } = render(<InstallOffer />);
    expect(offer()).not.toBeInTheDocument();

    const prompt = allowInstall();
    expect(screen.getByText("installHint")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "install" }));
    expect(prompt).toHaveBeenCalledTimes(1);

    // Cancelled in the browser's dialog: the browser would allow another try
    allowInstall();
    expect(offer()).not.toBeInTheDocument();
    unmount();
    render(<InstallOffer />);
    expect(offer()).not.toBeInTheDocument();
  });

  it("stays away once dismissed", () => {
    pretendBrowser(CHROME);
    const { unmount } = render(<InstallOffer />);
    const prompt = allowInstall();
    fireEvent.click(screen.getByRole("button", { name: "dismiss" }));
    expect(offer()).not.toBeInTheDocument();
    expect(prompt).not.toHaveBeenCalled();
    unmount();
    render(<InstallOffer />);
    expect(offer()).not.toBeInTheDocument();
  });

  it("doesn't promise to open files on Android", () => {
    pretendBrowser(ANDROID);
    render(<InstallOffer />);
    allowInstall();
    expect(screen.getByText("installHintMobile")).toBeInTheDocument();
  });

  it.each([
    ["iPhone", IPHONE, 5, "installHintIos"],
    ["iPad", MAC_SAFARI, 5, "installHintIos"],
    ["Mac", MAC_SAFARI, 0, "installHintMacSafari"],
  ])("says where Safari's own menu has it on %s", (_name, userAgent, maxTouchPoints, hint) => {
    pretendBrowser(userAgent, { maxTouchPoints });
    render(<InstallOffer />);
    expect(screen.getByText(hint)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "install" })).not.toBeInTheDocument();
  });

  it.each([
    ["a browser that can't", FIREFOX, {}],
    ["Safari that may lack web apps", MAC_SAFARI.replace("27.0", "18.6"), {}],
    ["a web view in another iPhone app", IPHONE.replace(/ Version.*/, " Mobile/15E148"), {}],
    ["the installed app on an iPhone", IPHONE, { standalone: true as const }],
  ])("shows nothing in %s", (_name, userAgent, more) => {
    pretendBrowser(userAgent, more);
    render(<InstallOffer />);
    expect(offer()).not.toBeInTheDocument();
  });

  it("doesn't promise offline use without HTTPS", () => {
    pretendBrowser(IPHONE);
    vi.stubGlobal("isSecureContext", false);
    render(<InstallOffer />);
    expect(offer()).not.toBeInTheDocument();
  });

  it("shows nothing inside another page", () => {
    pretendBrowser(IPHONE);
    vi.stubGlobal("top", {});
    render(<InstallOffer />);
    expect(offer()).not.toBeInTheDocument();
  });
});
