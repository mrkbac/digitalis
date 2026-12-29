/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import { act, renderHook } from "@testing-library/react";
import type { Mock } from "vitest";

import { useCurrentLayoutActions } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useLayoutNavigation } from "@digitalis/suite-base/hooks/useLayoutNavigation";
import LayoutBuilder from "@digitalis/suite-base/testing/builders/LayoutBuilder";
import { showToast } from "@digitalis/suite-base/ui/toast";
import { downloadTextFile } from "@digitalis/suite-base/util/download";
import * as filePicker from "@digitalis/suite-base/util/showOpenFilePicker";

import { useLayoutManager } from "../context/LayoutManagerContext";
import { useLayoutTransfer } from "./useLayoutTransfer";

vi.mock("@digitalis/suite-base/ui/toast", () => ({ showToast: vi.fn(), closeToast: vi.fn() }));

vi.mock("@digitalis/suite-base/context/CurrentLayoutContext", () => ({
  useCurrentLayoutActions: vi.fn(),
}));

vi.mock("@digitalis/suite-base/context/LayoutManagerContext", () => ({
  useLayoutManager: vi.fn(),
}));

vi.mock("@digitalis/suite-base/hooks/useLayoutNavigation", () => ({
  useLayoutNavigation: vi.fn(),
}));

const mockCloseOpenScreen = vi.fn();
vi.mock("@digitalis/suite-base/context/Workspace/useWorkspaceActions", () => ({
  useWorkspaceActions: () => ({ dialogActions: { dataSource: { close: mockCloseOpenScreen } } }),
}));

vi.mock("@digitalis/suite-base/util/download");
vi.mock("@digitalis/suite-base/util/showOpenFilePicker");

vi.mock("@digitalis/hooks", async () => ({
  ...(await vi.importActual("@digitalis/hooks")),
  useMountedState: () => () => true,
}));

describe("useLayoutTransfer", () => {
  const getLayoutMock = vi.fn();
  const saveNewLayoutMock = vi.fn();
  const getCurrentLayoutStateMock = vi.fn();
  const onSelectLayoutMock = vi.fn();
  const promptForUnsavedChangesMock = vi.fn();

  beforeEach(() => {
    (useLayoutManager as Mock).mockReturnValue({
      getLayout: getLayoutMock,
      saveNewLayout: saveNewLayoutMock,
    });

    (useCurrentLayoutActions as Mock).mockReturnValue({
      getCurrentLayoutState: getCurrentLayoutStateMock,
    });

    (useLayoutNavigation as Mock).mockReturnValue({
      promptForUnsavedChanges: promptForUnsavedChangesMock,
      onSelectLayout: onSelectLayoutMock,
    });

    vi.clearAllMocks();
  });

  it("preserves the approval marker when exporting a layout with edited data", async () => {
    const layout = LayoutBuilder.layout({ untrusted: true });
    const data = LayoutBuilder.data({ globalVariables: { keep: "working data" } });
    getCurrentLayoutStateMock.mockReturnValue({ selectedLayout: { id: layout.id, data } });
    getLayoutMock.mockResolvedValue(layout);
    const { result } = renderHook(() => useLayoutTransfer());

    await act(async () => {
      await result.current.exportLayout();
    });

    expect(getLayoutMock).toHaveBeenCalledWith(layout.id);
    expect(downloadTextFile).toHaveBeenCalledWith(
      JSON.stringify({ ...data, untrusted: true }, undefined, 2),
      "lichtblick-layout.json",
    );
  });

  it("exports the given layout with its unsaved changes, not the one in use", async () => {
    const used = LayoutBuilder.layout();
    const data = LayoutBuilder.data({ globalVariables: { from: "other" } });
    const other = {
      ...LayoutBuilder.layout(),
      name: "Other",
      untrusted: undefined,
      working: { data, savedAt: undefined },
    };
    getCurrentLayoutStateMock.mockReturnValue({
      selectedLayout: { id: used.id, name: used.name, data: used.baseline.data },
    });
    getLayoutMock.mockResolvedValue(other);
    const { result } = renderHook(() => useLayoutTransfer());

    await act(async () => {
      await result.current.exportLayout(other);
    });

    expect(getLayoutMock).toHaveBeenCalledWith(other.id);
    expect(downloadTextFile).toHaveBeenCalledWith(JSON.stringify(data, undefined, 2), "Other.json");
  });

  it("does not save a cancelled layout import", async () => {
    const controller = new AbortController();
    const content = JSON.stringify(LayoutBuilder.data()) ?? "";
    const file = new File([content], "cancelled.json");
    file.text = async () => {
      controller.abort();
      return content;
    };
    const { result } = renderHook(() => useLayoutTransfer());
    await act(async () => {
      await expect(
        result.current.parseAndInstallLayout(file, "local", controller.signal),
      ).rejects.toThrow();
    });
    expect(saveNewLayoutMock).not.toHaveBeenCalled();
    expect(onSelectLayoutMock).not.toHaveBeenCalled();
  });

  it("does not select a superseded layout when a save is already in progress", async () => {
    const controller = new AbortController();
    const layout = LayoutBuilder.layout();
    const content = JSON.stringify(LayoutBuilder.data()) ?? "";
    const file = new File([content], "cancelled.json");
    file.text = async () => content;
    saveNewLayoutMock.mockImplementationOnce(async () => {
      controller.abort();
      return layout;
    });
    const { result } = renderHook(() => useLayoutTransfer());
    await act(async () => {
      await expect(
        result.current.parseAndInstallLayout(file, "local", controller.signal),
      ).rejects.toThrow();
    });
    expect(saveNewLayoutMock).toHaveBeenCalledTimes(1);
    expect(onSelectLayoutMock).not.toHaveBeenCalled();
  });

  it.each([undefined, false, true])(
    "requires approval for imported scripts with trust marker %s",
    async (untrusted) => {
      const data = LayoutBuilder.data({
        userNodes: { sample: { name: "Sample", sourceCode: "export default () => 1;" } },
      });
      const content = JSON.stringify({ ...data, untrusted }) ?? "";
      const file = new File([content], "imported.json");
      file.text = async () => content;
      const newLayout = LayoutBuilder.layout({ untrusted: true });
      saveNewLayoutMock.mockResolvedValue(newLayout);
      const { result } = renderHook(() => useLayoutTransfer());

      await act(async () => {
        await result.current.parseAndInstallLayout(file, "local");
      });

      expect(saveNewLayoutMock).toHaveBeenCalledWith({
        name: "imported",
        data,
        permission: "CREATOR_WRITE",
        untrusted: true,
      });
      expect(onSelectLayoutMock).toHaveBeenCalledWith(newLayout);
    },
  );

  it("should import a layout and call onSelectLayout", async () => {
    promptForUnsavedChangesMock.mockResolvedValue(true);
    const content = JSON.stringify(LayoutBuilder.data()) ?? "";
    const mockFile = new File([content], "test-layout.json", {
      type: "application/json",
    });

    mockFile.text = async () => content;

    (filePicker.default as Mock).mockResolvedValue([{ file: mockFile }]);

    saveNewLayoutMock.mockResolvedValue({
      id: "123",
      name: "test-layout",
      data: content,
    });

    const { result } = renderHook(() => useLayoutTransfer());

    await act(async () => {
      await result.current.importLayout();
    });

    expect(saveNewLayoutMock).toHaveBeenCalled();
    expect(onSelectLayoutMock).toHaveBeenCalled();
    // The imported layout shows: the Open screen gives way to the workspace.
    expect(mockCloseOpenScreen).toHaveBeenCalled();
  });

  it("should not install a layout that fails validation", async () => {
    promptForUnsavedChangesMock.mockResolvedValue(true);
    // Missing required fields such as configById, globalVariables, etc.
    const content = JSON.stringify({ foo: BasicBuilder.string() }) ?? "";
    const mockFile = new File([content], "invalid-layout.json", {
      type: "application/json",
    });

    mockFile.text = async () => content;

    (filePicker.default as Mock).mockResolvedValue([{ file: mockFile }]);

    const { result } = renderHook(() => useLayoutTransfer());

    await act(async () => {
      await result.current.importLayout();
    });

    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("is not a valid layout"), {
      variant: "error",
    });
    expect(saveNewLayoutMock).not.toHaveBeenCalled();
    expect(onSelectLayoutMock).not.toHaveBeenCalled();
  });
});
