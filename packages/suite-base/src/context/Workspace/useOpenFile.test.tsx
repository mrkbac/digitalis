/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import { renderHook } from "@testing-library/react";
import type { Mock } from "vitest";

import {
  IDataSourceFactory,
  usePlayerSelection,
} from "@digitalis/suite-base/context/PlayerSelectionContext";
import { FILE_ACCEPT_TYPE } from "@digitalis/suite-base/context/Workspace/constants";
import { showToast } from "@digitalis/suite-base/ui/toast";
import showOpenFilePicker from "@digitalis/suite-base/util/showOpenFilePicker";

import { useOpenFile } from "./useOpenFile";

vi.mock("@digitalis/suite-base/context/PlayerSelectionContext", () => ({
  usePlayerSelection: vi.fn(),
}));

vi.mock("@digitalis/suite-base/util/showOpenFilePicker", () => ({ default: vi.fn() }));

vi.mock("@digitalis/suite-base/ui/toast", () => ({ showToast: vi.fn(), closeToast: vi.fn() }));

const SUPPORTED_FILE_TYPES = [".mcap"];

type Setup = {
  sourcesOverride?: IDataSourceFactory[];
  filesOverride?: File[];
};

describe("useOpenFile", () => {
  let selectSource: Mock;

  beforeEach(() => {
    selectSource = vi.fn().mockResolvedValue(true);
    (usePlayerSelection as Mock).mockReturnValue({ selectSource });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  function buildFile(extension: string, type: string): File {
    return new File([BasicBuilder.string()], `${BasicBuilder.string()}.${extension}`, {
      type,
    });
  }

  function setup({ filesOverride, sourcesOverride }: Setup = {}) {
    const sources: IDataSourceFactory[] = sourcesOverride ?? [
      {
        id: BasicBuilder.string(),
        type: "file",
        supportedFileTypes: SUPPORTED_FILE_TYPES,
      } as IDataSourceFactory,
    ];

    const fsHandles: FileSystemFileHandle[] = [];
    const files = filesOverride ?? [buildFile("mcap", FILE_ACCEPT_TYPE)];
    files.forEach((file) => {
      fsHandles.push({
        getFile: vi.fn().mockResolvedValue(file),
      } as unknown as FileSystemFileHandle);
    });

    (showOpenFilePicker as Mock).mockResolvedValue(
      files.map((file, i) => ({ file, handle: fsHandles[i] })),
    );

    return {
      ...renderHook(() => useOpenFile(sources)),
      sources,
      files,
      fsHandles,
    };
  }

  it("should select a valid file source", async () => {
    const { result, sources, fsHandles } = setup();

    await result.current();

    expect(selectSource).toHaveBeenCalledWith(sources[0]?.id, {
      type: "file",
      handles: fsHandles,
    });
  });

  it("opens plain files where the browser gives no handles (Firefox, Safari, phones)", async () => {
    const { result, sources, files } = setup();
    (showOpenFilePicker as Mock).mockResolvedValue(files.map((file) => ({ file })));

    await result.current();

    expect(selectSource).toHaveBeenCalledWith(sources[0]?.id, { type: "file", files });
  });

  it("opens files with different extensions that one multi-file source reads", async () => {
    const source = {
      id: BasicBuilder.string(),
      type: "file",
      supportedFileTypes: [".csv", ".tsv"],
      supportsMultiFile: true,
    } as IDataSourceFactory;
    const { result, fsHandles } = setup({
      sourcesOverride: [source],
      filesOverride: [buildFile("csv", "text/csv"), buildFile("tsv", "text/tab-separated-values")],
    });

    await result.current();

    expect(selectSource).toHaveBeenCalledWith(source.id, { type: "file", handles: fsHandles });
  });

  it("opens with the first source when an extension's data loader reads the same type", async () => {
    const builtIn = { id: "built-in", type: "file", supportedFileTypes: [".mcap"] };
    const loader = { id: "data-loader", type: "file", supportedFileTypes: [".mcap"] };
    const { result, fsHandles } = setup({
      sourcesOverride: [builtIn, loader] as IDataSourceFactory[],
    });

    await result.current();

    expect(selectSource).toHaveBeenCalledWith("built-in", { type: "file", handles: fsHandles });
  });

  it("should show error if multiple file extensions are selected", async () => {
    const { result } = setup({
      filesOverride: [buildFile("mcap", FILE_ACCEPT_TYPE), buildFile("txt", "text/plain")],
    });

    await expect(result.current()).rejects.toThrow(
      "Multiple file extensions detected: .mcap, .txt. All files must have the same extension.",
    );
    expect(showToast).toHaveBeenCalledWith(
      expect.stringContaining("Multiple file extensions detected"),
      { variant: "error" },
    );
  });

  it("should show error if no matching source is found", async () => {
    const { result } = setup({
      sourcesOverride: [
        {
          id: BasicBuilder.string(),
          type: "file",
          supportedFileTypes: [".json"],
        } as IDataSourceFactory,
      ],
    });

    await expect(result.current()).rejects.toThrow(
      "Cannot find a source to handle files with extension .mcap",
    );
    expect(showToast).toHaveBeenCalledWith(
      expect.stringContaining("Cannot find a source to handle files"),
      { variant: "error" },
    );
  });

  it("should show error if multiple files are selected but not supported", async () => {
    const { result } = setup({
      sourcesOverride: [
        {
          id: BasicBuilder.string(),
          type: "file",
          supportedFileTypes: [".json"],
        } as IDataSourceFactory,
      ],
      filesOverride: [buildFile("json", "application/json"), buildFile("json", "application/json")],
    });

    await expect(result.current()).rejects.toThrow(
      "Opening multiple .json files at once is not supported.",
    );
    expect(showToast).toHaveBeenCalledWith(
      expect.stringContaining("Opening multiple .json files at once"),
      { variant: "error" },
    );
  });
});
