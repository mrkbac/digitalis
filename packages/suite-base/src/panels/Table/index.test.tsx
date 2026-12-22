/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import TablePanelWithHoc, { TableConfig } from "./index";

// The Panel HOC is mocked to return the inner component, which takes config and saveConfig directly
const TablePanel = TablePanelWithHoc as unknown as React.ComponentType<{
  config: TableConfig;
  saveConfig: (config: Partial<TableConfig>) => void;
}>;

const mocks = vi.hoisted(() => ({ toolbarRenders: 0, value: undefined as unknown }));
vi.mock("@digitalis/suite-base/components/Panel", () => ({
  __esModule: true,
  default: (Component: React.ComponentType) => Component,
}));
vi.mock("@digitalis/suite-base/components/PanelToolbar", () => ({
  __esModule: true,
  default: ({ children }: React.PropsWithChildren) => {
    mocks.toolbarRenders++;
    return <div data-testid="panel-toolbar">{children}</div>;
  },
}));
vi.mock("@digitalis/suite-base/components/MessagePathSyntax/MessagePathInput", () => ({
  __esModule: true,
  default: ({ path }: { path: string }) => <div data-testid="path-input">{path}</div>,
}));
vi.mock("@digitalis/suite-base/components/MessagePathSyntax/useMessageDataItem", () => ({
  useMessageDataItem: () => [{ queriedData: [{ value: mocks.value }] }],
}));
const mockSetMessagePathDropConfig = vi.fn();
vi.mock("@digitalis/suite-base/components/PanelContext", () => ({
  usePanelContext: () => ({ setMessagePathDropConfig: mockSetMessagePathDropConfig }),
}));

describe("Table panel", () => {
  const saveConfig = vi.fn();
  const panel = (topicPath: string) => (
    <ThemeProvider isDark={false}>
      <TablePanel config={{ topicPath }} saveConfig={saveConfig} />
    </ThemeProvider>
  );

  it("shows a new message without rendering the toolbar again", () => {
    // Given
    mocks.value = [{ speed: 1 }];
    const { rerender } = render(panel("/a.items"));
    const rendersBefore = mocks.toolbarRenders;

    // When
    mocks.value = [{ speed: 2 }];
    rerender(panel("/a.items"));

    // Then
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(mocks.toolbarRenders).toBe(rendersBefore);

    // When the path changes
    rerender(panel("/b.items"));

    // Then
    expect(screen.getByTestId("path-input")).toHaveTextContent("/b.items");
    expect(mocks.toolbarRenders).toBe(rendersBefore + 1);
  });
});
