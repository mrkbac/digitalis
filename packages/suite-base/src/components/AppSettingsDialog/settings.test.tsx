/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Mock } from "vitest";

import { useAppConfigurationValue } from "@digitalis/suite-base/hooks/useAppConfigurationValue";
import { liveHistorySettings } from "@digitalis/suite-base/players/liveHistory/liveHistorySettings";
import { tailscaleServer } from "@digitalis/suite-base/util/tailscaleServer";

import { LiveHistorySettings, StepSize, TailscaleServerSettings } from "./settings";

vi.mock("@digitalis/suite-base/hooks/useAppConfigurationValue", () => ({
  useAppConfigurationValue: vi.fn(),
}));

describe("StepSize component", () => {
  const mockSetStepSize = vi.fn();

  beforeEach(() => {
    (useAppConfigurationValue as Mock).mockReturnValue([100, mockSetStepSize]);
    mockSetStepSize.mockClear();
  });

  it("renders the step size input field with default value", () => {
    render(<StepSize />);
    const input = screen.getByRole("spinbutton");
    expect(input).toBeInTheDocument();
    expect(input).toHaveValue(100);
  });

  it("calls setStepSize when user types a new number", () => {
    render(<StepSize />);
    const input = screen.getByRole("spinbutton");

    fireEvent.change(input, { target: { value: "250" } });

    expect(mockSetStepSize).toHaveBeenCalledWith(250);
  });
});

describe("LiveHistorySettings component", () => {
  beforeEach(() => {
    liveHistorySettings.getState().setWindowSec(30);
    liveHistorySettings.getState().setMaxMiB(128);
  });

  it("shows and changes the saved history length and memory limit", async () => {
    render(<LiveHistorySettings />);
    expect(screen.getByText("30 s")).toBeInTheDocument();
    expect(screen.getByText("128 MiB")).toBeInTheDocument();

    fireEvent.mouseDown(screen.getAllByRole("combobox")[0]!);
    await userEvent.click(await screen.findByRole("option", { name: "5 min" }));
    expect(liveHistorySettings.getState().windowSec).toBe(300);

    fireEvent.mouseDown(screen.getAllByRole("combobox")[1]!);
    await userEvent.click(await screen.findByRole("option", { name: "1 GiB" }));
    expect(liveHistorySettings.getState().maxMiB).toBe(1024);
  });
});

describe("TailscaleServerSettings component", () => {
  it("saves a valid server on leaving the field, and Tailscale's own when emptied", () => {
    render(<TailscaleServerSettings />);
    const input = screen.getByRole("textbox");
    const enter = (value: string) => {
      fireEvent.change(input, { target: { value } });
      fireEvent.blur(input);
    };
    enter("http://headscale.example.com");
    expect(input).toBeInvalid();
    expect(tailscaleServer.getState().server).toBeUndefined();

    enter("headscale.example.com/");
    expect(input).toBeValid();
    expect(input).toHaveValue("https://headscale.example.com");
    expect(tailscaleServer.getState().server).toBe("https://headscale.example.com");

    enter("");
    expect(tailscaleServer.getState().server).toBeUndefined();
  });
});
