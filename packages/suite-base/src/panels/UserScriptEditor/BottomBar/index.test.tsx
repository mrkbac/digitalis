/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import { fireEvent, render, screen } from "@testing-library/react";
import type { MockedFunction } from "vitest";
import "@testing-library/jest-dom/vitest";

import { useUserScriptState } from "@digitalis/suite-base/context/UserScriptStateContext";
import { Diagnostic, UserScriptLog } from "@digitalis/suite-base/players/UserScriptPlayer/types";
import UserScriptBuilder from "@digitalis/suite-base/testing/builders/UserScriptBuilder";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import BottomBar from "./index";

vi.mock("@digitalis/suite-base/context/UserScriptStateContext", () => ({
  useUserScriptState: vi.fn(),
}));

vi.mock("./DiagnosticsSection", () => ({
  __esModule: true,
  default: () => <div data-testid="diagnostics-section" />,
}));

vi.mock("./LogsSection", () => ({
  __esModule: true,
  default: () => <div data-testid="logs-section" />,
}));

const mockClearUserScriptLogs = vi.fn();
const mockUseUserScriptState = useUserScriptState as MockedFunction<typeof useUserScriptState>;

type SetupProps = {
  diagnostics?: readonly Diagnostic[];
  isOpen?: boolean;
  logs?: readonly UserScriptLog[];
  scriptId?: string;
};

function setup(props: SetupProps = {}) {
  const onOpen = vi.fn();
  const onClose = vi.fn();

  const utils = render(
    <ThemeProvider isDark={false}>
      <BottomBar
        diagnostics={props.diagnostics ?? []}
        logs={props.logs ?? []}
        scriptId={props.scriptId ?? BasicBuilder.string()}
        isOpen={props.isOpen ?? true}
        onOpen={onOpen}
        onClose={onClose}
      />
    </ThemeProvider>,
  );

  return { ...utils, onOpen, onClose };
}

describe("BottomBar", () => {
  beforeEach(() => {
    mockUseUserScriptState.mockReturnValue({
      clearUserScriptLogs: mockClearUserScriptLogs,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("should render the diagnostics section by default", () => {
    // Given
    // default tab

    // When
    setup();

    // Then
    expect(screen.getByTestId("diagnostics-section")).toBeInTheDocument();
    expect(screen.queryByTestId("logs-section")).not.toBeInTheDocument();
  });

  it("should switch to the logs section when the logs tab is clicked", () => {
    // Given
    setup();

    // When
    fireEvent.click(screen.getByTestId("np-logs"));

    // Then
    expect(screen.getByTestId("logs-section")).toBeInTheDocument();
    expect(screen.queryByTestId("diagnostics-section")).not.toBeInTheDocument();
  });

  it("shows only the tabs while it is closed, and opens at the clicked one", () => {
    const { onOpen } = setup({ isOpen: false });
    expect(screen.queryByTestId("diagnostics-section")).not.toBeInTheDocument();
    for (const tab of screen.getAllByRole("tab")) {
      expect(tab).toHaveAttribute("aria-selected", "false");
    }

    fireEvent.click(screen.getByTestId("np-errors"));

    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("closes with a click on the open tab, not with one on the other", () => {
    const { onClose } = setup();

    fireEvent.click(screen.getByTestId("np-logs"));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("np-logs"));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("should disable the Clear logs button when there are no logs", () => {
    // Given
    setup({ logs: [] });

    // When
    fireEvent.click(screen.getByTestId("np-logs"));

    // Then
    expect(screen.getByRole("button", { name: "Clear logs" })).toBeDisabled();
  });

  it("should clear logs when the Clear logs button is clicked", () => {
    // Given
    const scriptId = BasicBuilder.string();
    setup({ scriptId, logs: UserScriptBuilder.logs() });

    // When
    fireEvent.click(screen.getByTestId("np-logs"));
    fireEvent.click(screen.getByRole("button", { name: "Clear logs" }));

    // Then
    expect(mockClearUserScriptLogs).toHaveBeenCalledWith(scriptId);
  });

  it("should show the diagnostics count as a badge", () => {
    // Given
    const diagnostics = UserScriptBuilder.diagnostics(2);

    // When
    setup({ diagnostics });

    // Then
    expect(screen.getByText(String(diagnostics.length))).toBeInTheDocument();
  });
});
