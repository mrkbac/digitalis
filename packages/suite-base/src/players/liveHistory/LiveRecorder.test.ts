// SPDX-License-Identifier: MPL-2.0

import { LiveRecorder } from "./LiveRecorder";
import { liveHistorySettings } from "./liveHistorySettings";
import { evictClips, evictLiveRecordings } from "./liveRecordings";

const calls: string[] = [];
let fileSize = 0;
const remote = {
  start: vi.fn(async (name: string) => {
    calls.push(`start ${name.startsWith("live-") ? "file" : name}`);
  }),
  addChannel: vi.fn(async (key: number) => {
    calls.push(`channel ${key}`);
  }),
  append: vi.fn(async (messages: unknown[]) => {
    calls.push(`append ${messages.length}`);
    return { size: fileSize, startNs: 1n };
  }),
  stop: vi.fn(async () => {
    calls.push("stop");
  }),
  dropFiles: vi.fn(async (_names: string[]) => 5n),
  read: vi.fn(),
  backfill: vi.fn(async () => []),
  forget: vi.fn(async () => {
    calls.push("forget");
  }),
  releaseProxy: () => {},
};

vi.mock("@foxglove/comlink", () => ({
  wrap: () => remote,
  releaseProxy: "releaseProxy",
}));
vi.mock("./liveRecordings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./liveRecordings")>()),
  evictLiveRecordings: vi.fn(async () => ({ deleted: [] as string[], held: false })),
  evictClips: vi.fn(async () => [] as string[]),
  moveLiveRecordingsToFolder: vi.fn(async () => {}),
}));

const MIB = 1024 * 1024;
const channel = {
  topic: "/a",
  messageEncoding: "json",
  schema: { name: "S", encoding: "jsonschema", data: new Uint8Array() },
};
const flush = async () => {
  await vi.advanceTimersByTimeAsync(600);
};

describe("LiveRecorder", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
    fileSize = 0;
    vi.mocked(evictLiveRecordings).mockClear();
    (globalThis as { Worker?: unknown }).Worker = class {
      public terminate() {}
    };
    liveHistorySettings.getState().setDiskMiB(1024);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts a new file once the current one passes half the budget", async () => {
    remote.start.mockClear();
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://user:secret@robot.local:8765/x?token=t#f", serverName: "bridge" },
      onError: () => {},
    });
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
    fileSize = 513 * MIB;
    await flush();
    fileSize = 1; // the new file
    recorder.record(channel, { sec: 2, nsec: 0 }, new Uint8Array(1));
    await flush();
    await recorder.stop();

    expect(calls).toEqual([
      "start file",
      "channel 0",
      "append 1",
      "stop",
      "start file",
      // channels are registered again in the new file
      "channel 0",
      "append 1",
      "stop",
    ]);
    // Both files name the machine and carry the source without credentials.
    expect(remote.start.mock.calls).toEqual([
      [
        expect.stringMatching(/@robot\.local_8765\.mcap$/),
        "",
        { url: "ws://robot.local:8765/x", serverName: "bridge" },
      ],
      [
        expect.stringMatching(/@robot\.local_8765\.mcap$/),
        "",
        { url: "ws://robot.local:8765/x", serverName: "bridge" },
      ],
    ]);
  });

  it("records an alert's clip to one file with limits of its own, also while recording is off", async () => {
    remote.start.mockClear();
    liveHistorySettings.getState().setDiskMiB(0);
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://localhost:8765" },
      clip: "Low",
      onError: () => {},
    });
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
    liveHistorySettings.getState().setDiskMiB(100);
    fileSize = 90 * MIB;
    await flush();
    await recorder.stop();

    expect(remote.start.mock.calls).toEqual([
      [
        expect.stringMatching(/^clip-.*-Low@localhost_8765\.mcap$/),
        "",
        { url: "ws://localhost:8765/", alert: "Low" },
      ],
    ]);
    expect(evictClips).toHaveBeenLastCalledWith(100 * MIB);
    expect(evictLiveRecordings).not.toHaveBeenCalled();
  });

  it("records the next connection to a new file in the same worker, and reads both back", async () => {
    remote.start.mockClear();
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://localhost:8765" },
      onError: () => {},
    });
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
    await flush();
    await recorder.close(); // disconnected
    recorder.record(channel, { sec: 2, nsec: 0 }, new Uint8Array(1)); // reconnected
    await flush();

    expect(calls).toEqual([
      "start file",
      "channel 0",
      "append 1",
      "stop",
      "start file",
      "channel 0",
      "append 1",
    ]);
    const [first, second] = remote.start.mock.calls.map(([name]) => name);
    expect(first).not.toEqual(second);
    expect(recorder.startTime()).toEqual({ sec: 0, nsec: 1 });

    const page = (sec: number) => ({
      topic: "/a",
      receiveTime: { sec, nsec: 0 },
      message: {},
      sizeInBytes: 1,
      schemaName: "S",
    });
    const cursor = { file: "one.mcap", ns: 1_000_000_000n, skip: 1 };
    remote.read
      .mockResolvedValueOnce({ messages: [page(1)], next: cursor })
      .mockResolvedValueOnce({ messages: [page(2)] });
    const pages = [];
    for await (const messages of recorder.read({ sec: 0, nsec: 0 }, { sec: 3, nsec: 0 }, ["/a"])) {
      pages.push(messages.map((msg) => msg.receiveTime.sec));
    }
    expect(pages).toEqual([[1], [2]]);
    expect(remote.read.mock.calls.map((args) => args[4])).toEqual([undefined, cursor]);
    await recorder.stop();
  });

  it("gives the file after a reconnect its own name when the last one was rotated", async () => {
    remote.start.mockClear();
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://localhost:8765" },
      onError: () => {},
    });
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
    fileSize = 513 * MIB;
    await flush(); // rotated
    fileSize = 1;
    recorder.record(channel, { sec: 2, nsec: 0 }, new Uint8Array(1));
    await flush();
    await recorder.close(); // disconnected
    recorder.record(channel, { sec: 3, nsec: 0 }, new Uint8Array(1)); // reconnected
    await flush();
    await recorder.stop();

    const names = remote.start.mock.calls.map(([name]) => name);
    expect(names).toHaveLength(3);
    expect(new Set(names).size).toBe(3);
  });

  it.each(["close", "forget"] as const)(
    "writes what was recorded when %s() comes while the file is being created",
    async (finish) => {
      const opened = Promise.withResolvers<void>();
      remote.start.mockImplementationOnce(async () => {
        calls.push("start file");
        await opened.promise;
      });
      const recorder = new LiveRecorder({
        profile: "",
        source: { url: "ws://localhost:8765" },
        onError: () => {},
      });
      recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
      const finished = recorder[finish]();
      // The next connection's messages don't wait for the last file either.
      recorder.record(channel, { sec: 2, nsec: 0 }, new Uint8Array(1));
      await flush();
      opened.resolve();
      await finished;
      await flush();
      await recorder.stop();

      expect(calls).toEqual([
        "start file",
        "channel 0",
        "append 1",
        finish === "close" ? "stop" : "forget",
        "start file",
        "channel 0",
        "append 1",
        "stop",
      ]);
    },
  );

  it("finishes the last file before the worker ends when stopped right after a disconnect", async () => {
    const opened = Promise.withResolvers<void>();
    remote.start.mockImplementationOnce(async () => {
      calls.push("start file");
      await opened.promise;
    });
    (globalThis as { Worker?: unknown }).Worker = class {
      public terminate() {
        calls.push("terminate");
      }
    };
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://localhost:8765" },
      onError: () => {},
    });
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
    const closed = recorder.close();
    const stopped = recorder.stop();
    await flush();
    opened.resolve();
    await Promise.all([closed, stopped]);

    expect(calls).toEqual(["start file", "channel 0", "append 1", "stop", "terminate"]);
  });

  it("doesn't hang when writing the last batch fails while the file is being finished", async () => {
    const onError = vi.fn();
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://localhost:8765" },
      onError,
    });
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
    // The failure ends the worker, which then never answers the stop() behind the batch.
    remote.append.mockRejectedValueOnce(new Error("quota exceeded"));
    remote.stop.mockImplementationOnce(async () => {
      await new Promise<void>(() => {});
    });
    await recorder.close();
    await recorder.stop();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(await recorder.backfill({ sec: 1, nsec: 0 }, ["/a"], {})).toEqual([]);
  });

  it("forgets the old recording before the file that follows a clock reset starts", async () => {
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://localhost:8765" },
      onError: () => {},
    });
    recorder.record(channel, { sec: 5, nsec: 0 }, new Uint8Array(1));
    await flush();
    // The player doesn't wait for forget() before recording the next message.
    const forgot = recorder.forget();
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
    await forgot;
    await flush();

    // The worker drops what it recorded in the same call that finishes the file, so the new file,
    // started after it, stays readable.
    expect(calls).toEqual([
      "start file",
      "channel 0",
      "append 1",
      "forget",
      "start file",
      "channel 0",
      "append 1",
    ]);
    expect(recorder.startTime()).toEqual({ sec: 0, nsec: 1 });
    await recorder.stop();
  });

  it("keeps recordings when recording is turned off", async () => {
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://localhost:8765" },
      onError: () => {},
    });
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
    await flush();
    vi.mocked(evictLiveRecordings).mockClear();
    liveHistorySettings.getState().setDiskMiB(0);
    await recorder.stop();
    expect(evictLiveRecordings).not.toHaveBeenCalled();
  });

  it("counts the file being written toward the budget when evicting", async () => {
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://localhost:8765" },
      onError: () => {},
    });
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
    fileSize = 100 * MIB;
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(evictLiveRecordings).toHaveBeenLastCalledWith(1024 * MIB, 100 * MIB);
    await recorder.stop();
  });

  it("skips messages while the worker is behind, then records again", async () => {
    let finishAppend!: () => void;
    remote.append.mockImplementationOnce(async (messages: unknown[]) => {
      calls.push(`append ${messages.length}`);
      await new Promise<void>((resolve) => {
        finishAppend = resolve;
      });
      return { size: fileSize, startNs: 1n };
    });
    const onError = vi.fn();
    const onBehind = vi.fn();
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://localhost:8765" },
      onError,
      onBehind,
    });
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(200 * MIB));
    await flush(); // handed to the worker, which is still writing it
    recorder.record(channel, { sec: 2, nsec: 0 }, new Uint8Array(100 * MIB)); // skipped
    recorder.record(channel, { sec: 3, nsec: 0 }, new Uint8Array(1)); // skipped
    // A new channel's first message is kept: a latched topic sends it only once.
    recorder.record({ ...channel, topic: "/latched" }, { sec: 3, nsec: 0 }, new Uint8Array(1));
    // ...but not past twice the cap: many new channels can't grow the backlog without bound.
    recorder.record({ ...channel, topic: "/big" }, { sec: 3, nsec: 0 }, new Uint8Array(320 * MIB));
    expect(onBehind).toHaveBeenCalledTimes(1);
    finishAppend();
    await flush();
    recorder.record(channel, { sec: 4, nsec: 0 }, new Uint8Array(1));
    await flush();
    await recorder.stop();

    expect(onError).not.toHaveBeenCalled();
    expect(calls).toEqual([
      "start file",
      "channel 0",
      "append 1",
      "channel 1",
      "append 1",
      "append 1",
      "stop",
    ]);
  });

  it("has nothing to read back once recording failed", async () => {
    const onError = vi.fn();
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://localhost:8765" },
      onError,
    });
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
    await flush();
    expect(recorder.startTime()).toEqual({ sec: 0, nsec: 1 });

    remote.append.mockRejectedValueOnce(new Error("quota exceeded"));
    recorder.record(channel, { sec: 2, nsec: 0 }, new Uint8Array(1));
    await flush();

    expect(onError).toHaveBeenCalled();
    expect(recorder.failed()).toBe(true);
    expect(recorder.startTime()).toBeUndefined();
    await recorder.stop();
  });

  it("stops reading back the files the budget deleted", async () => {
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://localhost:8765" },
      onError: () => {},
    });
    vi.mocked(evictLiveRecordings).mockResolvedValue({ deleted: ["old.mcap"], held: false });
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
    await flush();
    await recorder.close();

    expect(remote.dropFiles).toHaveBeenLastCalledWith(["old.mcap"]);
    expect(recorder.startTime()).toEqual({ sec: 0, nsec: 5 });
    vi.mocked(evictLiveRecordings).mockResolvedValue({ deleted: [], held: false });
    await recorder.stop();
  });

  it("reports recordings deleted while they waited for the folder", async () => {
    const onHeldDeleted = vi.fn();
    const recorder = new LiveRecorder({
      profile: "",
      source: { url: "ws://localhost:8765" },
      onError: () => {},
      onHeldDeleted,
    });
    vi.mocked(evictLiveRecordings).mockResolvedValue({ deleted: ["old.mcap"], held: true });
    recorder.record(channel, { sec: 1, nsec: 0 }, new Uint8Array(1));
    await flush();
    await recorder.close();

    expect(onHeldDeleted).toHaveBeenCalledWith(1);
    vi.mocked(evictLiveRecordings).mockResolvedValue({ deleted: [], held: false });
    await recorder.stop();
  });
});
