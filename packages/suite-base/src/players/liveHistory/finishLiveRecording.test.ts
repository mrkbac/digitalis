// SPDX-License-Identifier: MPL-2.0

import { finishedLiveRecordingFile } from "./finishLiveRecording";
import type { LiveRecording } from "./liveRecordings";

const finish = vi.fn<(handle: FileSystemFileHandle) => Promise<boolean>>();
vi.mock("@foxglove/comlink", () => ({
  releaseProxy: Symbol("releaseProxy"),
  wrap: () => new Proxy({}, { get: (_target, key) => (key === "finish" ? finish : () => {}) }),
}));

const MAGIC = [0x89, 0x4d, 0x43, 0x41, 0x50, 0x30, 0x0d, 0x0a];
const CUT_OFF = new Uint8Array([...MAGIC, ...new Array<number>(20).fill(1)]);
const FINISHED = new Uint8Array([...CUT_OFF, ...MAGIC]);

function recording(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const state = { bytes };
  const rec: LiveRecording = {
    name,
    sizeBytes: bytes.length,
    lastModified: 1,
    location: "browser",
    active: false,
    file: async () => new File([state.bytes], name, { lastModified: 1 }),
    handle: {} as FileSystemFileHandle,
    remove: async () => {},
  };
  return { rec, state };
}

describe("finishedLiveRecordingFile", () => {
  const terminate = vi.fn();
  beforeEach(() => {
    finish.mockReset();
    terminate.mockReset();
    vi.stubGlobal(
      "Worker",
      class {
        public terminate = terminate;
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("finishes a cut-off recording first and returns the new file", async () => {
    const { rec, state } = recording("live-a.mcap", CUT_OFF);
    finish.mockImplementation(async () => {
      state.bytes = FINISHED;
      return true;
    });
    expect((await finishedLiveRecordingFile(rec)).size).toBe(FINISHED.length);
    expect(finish).toHaveBeenCalledExactlyOnceWith(rec.handle);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it("leaves finished recordings and the one being written alone", async () => {
    await finishedLiveRecordingFile(recording("live-b.mcap", FINISHED).rec);
    await finishedLiveRecordingFile({ ...recording("live-c.mcap", CUT_OFF).rec, active: true });
    expect(finish).not.toHaveBeenCalled();
  });

  it("returns the file as it is when finishing fails, and doesn't try again", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { rec } = recording("live-d.mcap", CUT_OFF);
    finish.mockRejectedValue(new Error("disk full"));
    expect((await finishedLiveRecordingFile(rec)).size).toBe(CUT_OFF.length);
    expect((await finishedLiveRecordingFile(rec)).size).toBe(CUT_OFF.length);
    expect(finish).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
