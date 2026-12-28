/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Mock } from "vitest";

import { SESSION_STORAGE_LAST_CRASH } from "@digitalis/suite-base/constants/browserStorageKeys";
import { useAppConfigurationValue } from "@digitalis/suite-base/hooks/useAppConfigurationValue";
import { SYNCED_SETTING_KEYS } from "@digitalis/suite-base/services/settingsSync/mergeSettings";

import CrashReportSettings from "./CrashReportSettings";

vi.mock("@digitalis/suite-base/hooks/useAppConfigurationValue", () => ({
  useAppConfigurationValue: vi.fn(),
}));

describe("CrashReportSettings", () => {
  const setIsOn = vi.fn();

  beforeEach(() => {
    sessionStorage.clear();
    (useAppConfigurationValue as Mock).mockReturnValue([undefined, setIsOn]);
  });

  it("is off until the user turns it on", () => {
    render(<CrashReportSettings />);
    const checkbox = screen.getByRole("checkbox", { name: "Send crash reports" });
    expect(checkbox).not.toBeChecked();

    fireEvent.click(checkbox);

    expect(setIsOn).toHaveBeenCalledWith(true);
  });

  it("stays on this device", () => {
    expect(SYNCED_SETTING_KEYS).not.toContain("crashReports");
  });

  it("shows an example before a crash", () => {
    render(<CrashReportSettings />);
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
    render(<CrashReportSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Show what is sent" }));

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText(/"error": "RangeError"/)).toBeInTheDocument();
  });
});
