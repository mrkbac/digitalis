// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as Comlink from "@foxglove/comlink";
import { BasicBuilder } from "@lichtblick/test-builders";

import { WorkerIterableSourceWorker } from "@digitalis/suite-base/players/IterablePlayer/WorkerIterableSourceWorker";

import { RemoteFile } from "./RemoteFile";
import { RosDb3IterableSource } from "./RosDb3IterableSource";
import { initialize } from "./RosDb3IterableSourceWorker.worker";

vi.mock("@foxglove/comlink", () => ({
  expose: vi.fn((val) => val),
  proxy: vi.fn((val) => val),
  transferHandlers: {
    set: vi.fn(),
  },
}));

vi.mock("./RosDb3IterableSource");
vi.mock("@digitalis/suite-base/players/IterablePlayer/WorkerIterableSourceWorker");

describe("initialize", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should initialize with multiple files", async () => {
    const filename1 = `${BasicBuilder.string()}.bag`;
    const filename2 = `${BasicBuilder.string()}.bag`;
    const files = [new File(["data"], filename1), new File(["data"], filename2)];

    const result = await initialize({ files });

    expect(RosDb3IterableSource).toHaveBeenCalledWith(files);
    expect(WorkerIterableSourceWorker).toHaveBeenCalled();
    expect(Comlink.proxy).toHaveBeenCalled();
    expect(result).toBeInstanceOf(WorkerIterableSourceWorker);
  });

  it("should initialize with a single file", async () => {
    const filename = `${BasicBuilder.string()}.bag`;
    const file = new File(["data"], filename);

    const result = await initialize({ file });

    expect(RosDb3IterableSource).toHaveBeenCalledWith([file]);
    expect(WorkerIterableSourceWorker).toHaveBeenCalled();
    expect(Comlink.proxy).toHaveBeenCalled();
    expect(result).toBeInstanceOf(WorkerIterableSourceWorker);
  });

  it("should open remote files", async () => {
    const files = [{ size: 1 }, { size: 2 }] as RemoteFile[];
    vi.spyOn(RemoteFile, "open").mockImplementation(async (url) => files[Number(url)]!);

    await initialize({ urls: ["0", "1"], credentials: "include" });

    expect(RemoteFile.open).toHaveBeenCalledWith("0", "include");
    expect(RosDb3IterableSource).toHaveBeenCalledWith(files);
  });

  it("should throw without files", async () => {
    await expect(initialize({})).rejects.toThrow("files or urls required");
  });
});
