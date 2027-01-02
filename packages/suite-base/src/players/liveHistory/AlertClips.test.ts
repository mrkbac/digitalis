// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";

import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { AlertClips, MAX_CLIP_BYTES, MAX_CLIP_SEC, MAX_CLIPS_PER_CONNECTION } from "./AlertClips";
import { LiveHistoryBuffer } from "./LiveHistoryBuffer";

const SEC = 1_000_000_000n;
const channel = {
  topic: "/value",
  messageEncoding: "json",
  schema: { name: "S", encoding: "jsonschema", data: new Uint8Array() },
};

describe("AlertClips", () => {
  let now: Time;
  let history: LiveHistoryBuffer;
  let clips: AlertClips;
  let size: number;
  /** Per clip what was written: topic, receive time and publish time in seconds */
  let files: { label: string; messages: [string, number, number][]; fail: (e: Error) => void }[];
  let stop: () => Promise<void>;

  const receive = (sec: number, topic = "/value") => {
    now = { sec, nsec: 0 };
    const msg: MessageEvent = {
      topic,
      receiveTime: now,
      publishTime: now,
      message: {},
      sizeInBytes: 1,
      schemaName: "S",
    };
    history.add(msg);
    clips.add(rawOf(msg), now, now);
  };
  const rawOf = ({ topic }: MessageEvent) => ({
    data: { byteLength: size } as Uint8Array,
    channel: { ...channel, topic },
  });
  const keep = async (sec: number, beforeSec = 3, afterSec = 2) =>
    await clips.keep({ at: { sec, nsec: 0 }, beforeSec, afterSec, label: `at ${sec}` });
  const times = (index: number) => files[index]!.messages.map(([, sec]) => sec);

  beforeEach(() => {
    vi.useFakeTimers();
    now = { sec: 0, nsec: 0 };
    size = 1;
    files = [];
    stop = async () => {};
    history = new LiveHistoryBuffer({ windowNs: 30n * SEC, maxBytes: 1000 });
    clips = new AlertClips({
      history,
      rawOf,
      now: () => now,
      createRecorder: ({ label, onError }) => {
        const messages: [string, number, number][] = [];
        files.push({ label, messages, fail: onError });
        return {
          record: ({ topic }, receiveTime, _data, publishTime) => {
            messages.push([topic, receiveTime.sec, publishTime?.sec ?? -1]);
          },
          stop: async () => {
            await stop();
          },
        };
      },
    });
    receive(1, "/map");
    for (let sec = 2; sec <= 10; sec++) {
      receive(sec);
    }
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the time before and after the alert, starting with the state at its start", async () => {
    const result = keep(10);
    for (let sec = 11; sec <= 14; sec++) {
      receive(sec);
    }
    expect(files[0]!.messages).toEqual([
      // latched long before: at the clip's start, so it doesn't stretch the clip
      ["/map", 7, 1],
      ["/value", 7, 7],
      ["/value", 8, 8],
      ["/value", 9, 9],
      ["/value", 10, 10],
      ["/value", 11, 11],
      ["/value", 12, 12],
    ]);
    await expect(result).resolves.toEqual({ type: "kept", durationSec: 5, isPartial: false });
  });

  it("ends without further messages once its time is over", async () => {
    const result = keep(10);
    now = { sec: 12, nsec: 0 };
    vi.advanceTimersByTime(1000);
    await expect(result).resolves.toMatchObject({ type: "kept", durationSec: 5 });
  });

  it("ends although the server's clock stands still", async () => {
    const result = keep(10);
    vi.advanceTimersByTime(40_000);
    await expect(result).resolves.toEqual({ type: "kept", durationSec: 3, isPartial: true });
  });

  it("says so when the history doesn't go back far enough", async () => {
    const result = keep(10, 20);
    receive(13);
    await expect(result).resolves.toMatchObject({ isPartial: true });
  });

  it("makes the clip longer for alerts during it, up to a limit", async () => {
    const first = keep(10);
    receive(11);
    await expect(keep(11)).resolves.toEqual({ type: "covered" });
    for (let sec = 12; sec <= 400; sec++) {
      vi.advanceTimersByTime(1000);
      receive(sec);
      if (sec < 7 + MAX_CLIP_SEC) {
        void keep(sec);
      }
    }
    expect(files).toHaveLength(1);
    await expect(first).resolves.toEqual({
      type: "kept",
      durationSec: MAX_CLIP_SEC,
      isPartial: false,
    });
  });

  it("keeps nothing again when the history is replayed", async () => {
    void keep(10);
    receive(13);
    await expect(keep(10)).resolves.toEqual({ type: "covered" });
    // the clock was reset: these are other times
    clips.reset();
    void keep(10);
    expect(files).toHaveLength(2);
  });

  it("has no clip of what is not in memory any more", async () => {
    receive(50); // 30 s are kept
    await expect(keep(10)).resolves.toEqual({ type: "tooOld" });
    expect(files).toHaveLength(0);
  });

  it("keeps an earlier alert of the replayed history beside the open clip", async () => {
    const live = keep(10, 2);
    await expect(keep(5, 2, 20)).resolves.toEqual({
      type: "kept",
      durationSec: 7,
      isPartial: true,
    });
    expect(times(1)).toEqual([3, 3, 4, 5, 6, 7, 8, 9, 10]);
    receive(13);
    await expect(live).resolves.toMatchObject({ type: "kept", durationSec: 4, isPartial: false });
  });

  it("ignores an alert from before the clock was reset", async () => {
    clips.reset();
    now = { sec: 1, nsec: 0 };
    await expect(keep(10)).resolves.toEqual({ type: "covered" });
    expect(files).toHaveLength(0);
  });

  it("stops at a number of clips per connection, and says so once", async () => {
    for (let i = 0; i < MAX_CLIPS_PER_CONNECTION; i++) {
      clips.reset(); // e.g. a recording played in a loop
      receive(100 + i * 10);
      void keep(100 + i * 10);
    }
    receive(1000);
    await expect(keep(1000)).resolves.toEqual({
      type: "limit",
      maxClips: MAX_CLIPS_PER_CONNECTION,
    });
    await expect(keep(1000)).resolves.toEqual({ type: "covered" });
    expect(files).toHaveLength(MAX_CLIPS_PER_CONNECTION);
  });

  it("keeps the newest data when there is too much", async () => {
    size = MAX_CLIP_BYTES / 4;
    const result = keep(10, 8);
    expect(times(0)).toEqual([9, 9, 10]); // the map's state, then two messages
    receive(11);
    receive(12);
    receive(13);
    await expect(result).resolves.toMatchObject({ type: "kept", isPartial: true });
  });

  it("goes on after the alert when older data was too much", async () => {
    size = MAX_CLIP_BYTES / 4;
    void keep(10, 8);
    size = MAX_CLIP_BYTES / 8;
    receive(11);
    receive(12);
    expect(times(0)).toEqual([9, 9, 10, 11, 12]);
  });

  it("counts the state at the start, and leaves out what is too much", async () => {
    for (const topic of ["/a", "/b", "/c"]) {
      receive(10, topic);
    }
    receive(20);
    size = MAX_CLIP_BYTES * 0.4;
    const result = keep(20, 1, 0);
    // the message of the alert, and one of the five states
    expect(files[0]!.messages).toHaveLength(2);
    await expect(result).resolves.toMatchObject({ type: "kept", isPartial: true });
  });

  it("can keep an alert again when its clip couldn't be finished", async () => {
    stop = async () => {
      throw new Error("Disk full");
    };
    await expect(keep(8, 1, 1)).resolves.toMatchObject({ type: "failed" });
    stop = async () => {};
    await expect(keep(8, 1, 1)).resolves.toMatchObject({ type: "kept" });
  });

  it("can keep an alert again after an error while its clip was being finished", async () => {
    const stopped = Promise.withResolvers<void>();
    const stops = vi.fn(async () => {
      await stopped.promise;
    });
    stop = stops;
    const failing = keep(8, 1, 1);
    files[0]!.fail(new Error("Disk full"));
    stopped.resolve();
    await expect(failing).resolves.toMatchObject({ type: "failed" });
    expect(stops).toHaveBeenCalledTimes(1);
    stop = async () => {};
    await expect(keep(8, 1, 1)).resolves.toMatchObject({ type: "kept" });
  });

  it("keeps what is there when the connection ends, and reports a failure", async () => {
    const result = keep(10);
    receive(11);
    clips.finish();
    await expect(result).resolves.toEqual({ type: "kept", durationSec: 4, isPartial: true });

    receive(50);
    const failing = keep(50);
    files[1]!.fail(new Error("Disk full"));
    await expect(failing).resolves.toEqual({ type: "failed", error: new Error("Disk full") });
  });
});
