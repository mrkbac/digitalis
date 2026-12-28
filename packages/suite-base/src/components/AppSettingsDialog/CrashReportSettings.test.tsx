/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import { SESSION_STORAGE_LAST_CRASH } from "@digitalis/suite-base/constants/browserStorageKeys";
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import { SYNCED_SETTING_KEYS } from "@digitalis/suite-base/services/settingsSync/mergeSettings";
import { reportCrash } from "@digitalis/suite-base/util/crashReporter";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";

import CrashReportSettings from "./CrashReportSettings";

function renderSettings(configuration = makeMockAppConfiguration()) {
  return render(
    <AppConfigurationContext.Provider value={configuration}>
      <CrashReportSettings />
    </AppConfigurationContext.Provider>,
  );
}

describe("CrashReportSettings", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it("is off until the user turns it on", async () => {
    const configuration = makeMockAppConfiguration();
    const { unmount } = renderSettings(configuration);
    const checkbox = screen.getByRole("checkbox", {
      name: "Send crash reports",
    });
    expect(checkbox).not.toBeChecked();

    await act(async () => {
      fireEvent.click(checkbox);
    });

    expect(configuration.get(AppSetting.CRASH_REPORTS)).toBe(true);
    unmount();
    renderSettings(configuration);
    expect(screen.getByRole("checkbox", { name: "Send crash reports" })).toBeChecked();
  });

  it("stays on this device", () => {
    expect(SYNCED_SETTING_KEYS).not.toContain("crashReports");
  });

  it("shows an example before a crash", () => {
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Show what is sent" }));

    expect(screen.getByText(/Nothing has crashed/)).toBeInTheDocument();
    expect(screen.getByText(/"error": "TypeError"/)).toBeInTheDocument();
  });

  it.each([
    [true, /tried to send it/],
    [false, /It was not sent/],
  ])("shows the last crash and whether it was sent (%s)", (isSendAttempted, text) => {
    sessionStorage.setItem(
      SESSION_STORAGE_LAST_CRASH,
      JSON.stringify({ isSendAttempted, report: { error: "RangeError" } }) ?? "",
    );
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Show what is sent" }));

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText(/"error": "RangeError"/)).toBeInTheDocument();
  });

  it("shows a crash that happens while the report is open", async () => {
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Show what is sent" }));
    const error = new RangeError("secret");
    error.stack = `at a (${window.location.origin}/main.0123456789abcdef.js:1:2)`;

    await act(async () => {
      await reportCrash("error", error);
    });

    expect(screen.getByText(/It was not sent/)).toBeInTheDocument();
    expect(screen.getByText(/"error": "RangeError"/)).toBeInTheDocument();
  });
});
