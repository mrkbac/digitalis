/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import LayoutBuilder from "@digitalis/suite-base/testing/builders/LayoutBuilder";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { Sidebar } from "./index";

const TYPES_PATH = "/studio_script/generatedTypes.ts";

vi.mock("./ScriptsList", () => ({
  ScriptsList: () => <div data-testid="scripts-list-panel" />,
}));

vi.mock("./Templates", () => ({
  Templates: () => <div data-testid="templates-panel" />,
}));

vi.mock("./Utilities", () => ({
  Utilities: ({ gotoUtils }: { gotoUtils: (filePath: string) => void }) =>
    ["/studio_script/pointClouds.ts", TYPES_PATH, "/studio_script/missing.ts"].map((path) => (
      <button
        key={path}
        onClick={() => {
          gotoUtils(path);
        }}
      >
        {path}
      </button>
    )),
}));

function renderSidebar(props: Partial<React.ComponentProps<typeof Sidebar>> = {}) {
  const setScriptOverride = props.setScriptOverride ?? vi.fn();

  render(
    <ThemeProvider isDark={false}>
      <Sidebar
        userScripts={props.userScripts ?? LayoutBuilder.userScripts()}
        selectScript={props.selectScript ?? vi.fn()}
        deleteScript={props.deleteScript ?? vi.fn()}
        setScriptOverride={setScriptOverride}
        setUserScripts={props.setUserScripts ?? vi.fn()}
        addNewScript={props.addNewScript ?? vi.fn()}
        selectedScriptId={props.selectedScriptId}
        selectedScript={props.selectedScript}
        script={props.script}
        typesLib="export type Topics = never;"
      />
    </ThemeProvider>,
  );

  return { setScriptOverride };
}

describe("Sidebar", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("should render the three explorer tabs", () => {
    // Given

    // When
    renderSidebar();

    // Then
    expect(screen.getByTestId("node-explorer")).toBeInTheDocument();
    expect(screen.getByTestId("utils-explorer")).toBeInTheDocument();
    expect(screen.getByTestId("templates-explorer")).toBeInTheDocument();
  });

  it("should not render any panel by default", () => {
    // Given

    // When
    renderSidebar();

    // Then
    expect(screen.queryByTestId("scripts-list-panel")).not.toBeInTheDocument();
  });

  it("should show the scripts list panel when the scripts tab is selected", () => {
    // Given
    renderSidebar();

    // When
    fireEvent.click(screen.getByTestId("node-explorer"));

    // Then
    expect(screen.getByTestId("scripts-list-panel")).toBeInTheDocument();
  });

  it("should show the templates panel when the templates tab is selected", () => {
    // Given
    renderSidebar();

    // When
    fireEvent.click(screen.getByTestId("templates-explorer"));

    // Then
    expect(screen.getByTestId("templates-panel")).toBeInTheDocument();
  });

  it("should close the active panel when the same tab is clicked again", () => {
    // Given
    renderSidebar();
    fireEvent.click(screen.getByTestId("node-explorer"));

    // When
    fireEvent.click(screen.getByTestId("node-explorer"));

    // Then
    expect(screen.queryByTestId("scripts-list-panel")).not.toBeInTheDocument();
  });

  it("should show a utility's code without letting it be edited", () => {
    // Given
    const { setScriptOverride } = renderSidebar();
    fireEvent.click(screen.getByTestId("utils-explorer"));

    // When
    fireEvent.click(screen.getByText("/studio_script/pointClouds.ts"));

    // Then
    expect(setScriptOverride).toHaveBeenCalledWith(
      {
        filePath: "/studio_script/pointClouds.ts",
        code: expect.stringContaining("export function convertToRangeView") as string,
        readOnly: true,
      },
      2,
    );
  });

  it("should show the types of the opened data source", () => {
    // Given
    const { setScriptOverride } = renderSidebar();
    fireEvent.click(screen.getByTestId("utils-explorer"));

    // When
    fireEvent.click(screen.getByText(TYPES_PATH));

    // Then
    expect(setScriptOverride).toHaveBeenCalledWith(
      { filePath: TYPES_PATH, code: "export type Topics = never;", readOnly: true },
      2,
    );
  });

  it("should not override the script when the utility does not exist", () => {
    // Given
    const { setScriptOverride } = renderSidebar();
    fireEvent.click(screen.getByTestId("utils-explorer"));

    // When
    fireEvent.click(screen.getByText("/studio_script/missing.ts"));

    // Then
    expect(setScriptOverride).not.toHaveBeenCalled();
  });
});
