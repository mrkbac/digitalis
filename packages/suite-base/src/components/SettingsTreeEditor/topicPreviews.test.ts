// SPDX-License-Identifier: MPL-2.0

import type { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import type { IteratorResult } from "@digitalis/suite-base/players/IterablePlayer/IIterableSource";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";

import {
  acquireTopicThumbnail,
  cachedTopicThumbnail,
  hasThumbnail,
  recordingTopicRates,
} from "./topicPreviews";

vi.mock("@digitalis/suite-base/components/Catalog/thumbnail", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  imageToThumbnail: vi.fn(async () => "data:image/jpeg;base64,AAAA"),
}));

const RECORDING = [PLAYER_CAPABILITIES.playbackControl];
const LIVE = [PLAYER_CAPABILITIES.playbackControl, PLAYER_CAPABILITIES.liveHistory];

let playerCount = 0;

function makeSource({
  capabilities = RECORDING,
  getBatchIterator = () => undefined,
  // A new player for each test, so the frame cache doesn't carry over
  playerId = `player-${++playerCount}`,
}: {
  capabilities?: string[];
  getBatchIterator?: MessagePipelineContext["getBatchIterator"];
  playerId?: string;
} = {}) {
  return {
    playerState: {
      playerId,
      presence: "present",
      progress: {},
      capabilities,
      profile: undefined,
      activeData: {
        messages: [],
        totalBytesReceived: 0,
        isPlaying: false,
        speed: 1,
        lastSeekTime: 0,
        topics: [],
        datatypes: new Map(),
        startTime: { sec: 0, nsec: 0 },
        currentTime: { sec: 4, nsec: 0 },
        endTime: { sec: 10, nsec: 0 },
        topicStats: new Map([
          // 31 messages over 10 s, first to last
          [
            "/camera/front/image_raw",
            {
              numMessages: 31,
              firstMessageTime: { sec: 0, nsec: 0 },
              lastMessageTime: { sec: 10, nsec: 0 },
            },
          ],
          ["/odom", { numMessages: 1 }],
        ]),
      },
    },
    sortedTopics: [
      { name: "/camera/front/image_raw", schemaName: "sensor_msgs/msg/CompressedImage" },
      { name: "/camera/front/video", schemaName: "foxglove.CompressedVideo" },
      { name: "/odom", schemaName: "nav_msgs/msg/Odometry" },
    ],
    getBatchIterator,
  } as unknown as MessagePipelineContext;
}

async function* messages(...payloads: unknown[]): AsyncIterableIterator<Readonly<IteratorResult>> {
  for (const message of payloads) {
    yield { type: "message-event", msgEvent: { message } } as unknown as IteratorResult;
  }
}

describe("recordingTopicRates", () => {
  it("rates a recording's topics by their messages over their time span", () => {
    const rates = recordingTopicRates(makeSource());
    expect(rates.get("/camera/front/image_raw")).toBe(3);
    // One message over the 10 s recording
    expect(rates.get("/odom")).toBe(0.1);
  });

  it("rates nothing on a live source", () => {
    expect(recordingTopicRates(makeSource({ capabilities: LIVE })).size).toBe(0);
  });
});

describe("hasThumbnail", () => {
  it("is true for a recording's image topics other than video", () => {
    const source = makeSource();
    expect(hasThumbnail(source, "/camera/front/image_raw")).toBe(true);
    expect(hasThumbnail(source, "/camera/front/video")).toBe(false);
    expect(hasThumbnail(source, "/odom")).toBe(false);
    expect(hasThumbnail(source, "/not/listed")).toBe(false);
  });

  it("is false on a live source", () => {
    expect(hasThumbnail(makeSource({ capabilities: LIVE }), "/camera/front/image_raw")).toBe(false);
  });
});

/**
 * A read that waits for a message until it is ended, like one over a long stretch without frames.
 * With `isEndWaiting`, ending it waits for the pending message too, like a user script's topic.
 */
function pendingRead({ isEndWaiting = false }: { isEndWaiting?: boolean } = {}) {
  let finish: (() => void) | undefined;
  const end = vi.fn();
  const finishRead = () => {
    finish?.();
  };
  const iterator: AsyncIterableIterator<Readonly<IteratorResult>> = {
    next: async () =>
      await new Promise((resolve) => {
        finish = () => {
          resolve({ done: true, value: undefined });
        };
      }),
    return: async () => {
      end();
      if (!isEndWaiting) {
        finish?.();
      }
      return { done: true as const, value: undefined };
    },
    [Symbol.asyncIterator]() {
      return iterator;
    },
  };
  return { iterator, end, finishRead };
}

const FRAME = { data: new Uint8Array([1, 2, 3]), format: "jpeg" };
const TOPIC = "/camera/front/image_raw";

describe("acquireTopicThumbnail", () => {
  it("renders the first message from the playhead, once per player and topic", async () => {
    const getBatchIterator = vi.fn(() => messages(FRAME));
    const source = makeSource({ getBatchIterator });

    expect(await acquireTopicThumbnail(source, TOPIC).thumbnail).toBe(
      "data:image/jpeg;base64,AAAA",
    );
    expect(await acquireTopicThumbnail(source, TOPIC).thumbnail).toBe(
      "data:image/jpeg;base64,AAAA",
    );
    expect(getBatchIterator).toHaveBeenCalledTimes(1);
    expect(getBatchIterator).toHaveBeenCalledWith(TOPIC, { start: { sec: 4, nsec: 0 } });
  });

  it("gives no frame for a topic without image messages or a failing read", async () => {
    const empty = makeSource({ getBatchIterator: () => messages() });
    expect(await acquireTopicThumbnail(empty, TOPIC).thumbnail).toBeUndefined();

    // oxlint-disable-next-line require-yield -- the read fails before its first message
    async function* failing(): AsyncIterableIterator<Readonly<IteratorResult>> {
      throw new Error("read failed");
    }
    const broken = makeSource({ getBatchIterator: () => failing() });
    expect(await acquireTopicThumbnail(broken, TOPIC).thumbnail).toBeUndefined();
  });

  it("reads again for a topic that had no frame, e.g. after a seek", async () => {
    const getBatchIterator = vi
      .fn<MessagePipelineContext["getBatchIterator"]>()
      .mockReturnValueOnce(messages())
      .mockReturnValueOnce(messages(FRAME));
    const source = makeSource({ getBatchIterator });

    expect(await acquireTopicThumbnail(source, TOPIC).thumbnail).toBeUndefined();
    expect(await acquireTopicThumbnail(source, TOPIC).thumbnail).toBe(
      "data:image/jpeg;base64,AAAA",
    );
    expect(getBatchIterator).toHaveBeenCalledTimes(2);
  });

  it("ends a running read when its last picker releases it, and reads again next time", async () => {
    const read = pendingRead();
    const getBatchIterator = vi
      .fn<MessagePipelineContext["getBatchIterator"]>()
      .mockReturnValueOnce(read.iterator)
      .mockReturnValueOnce(messages(FRAME));
    const source = makeSource({ getBatchIterator });

    const first = acquireTopicThumbnail(source, TOPIC);
    const second = acquireTopicThumbnail(source, TOPIC);
    first.release();
    // Another picker still waits for the frame
    expect(read.end).not.toHaveBeenCalled();

    second.release();
    second.release();
    expect(read.end).toHaveBeenCalledTimes(1);
    expect(await first.thumbnail).toBeUndefined();

    expect(await acquireTopicThumbnail(source, TOPIC).thumbnail).toBe(
      "data:image/jpeg;base64,AAAA",
    );
    expect(getBatchIterator).toHaveBeenCalledTimes(2);
  });

  it("starts no second read of a topic while a released one still ends", async () => {
    const read = pendingRead({ isEndWaiting: true });
    const getBatchIterator = vi
      .fn<MessagePipelineContext["getBatchIterator"]>()
      .mockReturnValueOnce(read.iterator)
      .mockReturnValueOnce(messages(FRAME));
    const source = makeSource({ getBatchIterator });

    acquireTopicThumbnail(source, TOPIC).release();
    const reopened = acquireTopicThumbnail(source, TOPIC);
    const closedAgain = acquireTopicThumbnail(source, TOPIC);
    closedAgain.release();
    await Promise.resolve();
    expect(getBatchIterator).toHaveBeenCalledTimes(1);

    read.finishRead();
    expect(await reopened.thumbnail).toBe("data:image/jpeg;base64,AAAA");
    expect(getBatchIterator).toHaveBeenCalledTimes(2);
  });

  it("gives a frame already read without waiting, and none before", async () => {
    const source = makeSource({ getBatchIterator: () => messages(FRAME) });
    expect(cachedTopicThumbnail(source, TOPIC)).toBeUndefined();

    const shown = acquireTopicThumbnail(source, TOPIC);
    expect(cachedTopicThumbnail(source, TOPIC)).toBeUndefined();
    await shown.thumbnail;
    expect(cachedTopicThumbnail(source, TOPIC)).toBe("data:image/jpeg;base64,AAAA");
  });

  it("keeps the frames of compared sides apart on the same player", async () => {
    const readSideA = vi.fn(() => messages(FRAME));
    const readSideB = vi.fn(() => messages(FRAME));
    // Each side reads its own recording's topic of that name
    const sideA = makeSource({ getBatchIterator: readSideA, playerId: "compare-player" });
    const sideB = makeSource({ getBatchIterator: readSideB, playerId: "compare-player" });

    await acquireTopicThumbnail(sideA, TOPIC).thumbnail;
    expect(cachedTopicThumbnail(sideB, TOPIC)).toBeUndefined();
    await acquireTopicThumbnail(sideB, TOPIC).thumbnail;
    expect(readSideA).toHaveBeenCalledTimes(1);
    expect(readSideB).toHaveBeenCalledTimes(1);
  });

  it("drops the frames of a previous data source", async () => {
    const getBatchIterator = vi.fn(() => messages(FRAME));
    const previous = makeSource({ getBatchIterator, playerId: "previous-player" });
    const shown = acquireTopicThumbnail(previous, TOPIC);
    await shown.thumbnail;
    shown.release();
    // Kept while the same source is open
    const reopened = acquireTopicThumbnail(previous, TOPIC);
    await reopened.thumbnail;
    reopened.release();
    expect(getBatchIterator).toHaveBeenCalledTimes(1);

    await acquireTopicThumbnail(makeSource({ getBatchIterator }), TOPIC).thumbnail;
    // Back on the previous player, its frame was dropped and is read again
    await acquireTopicThumbnail(previous, TOPIC).thumbnail;
    expect(getBatchIterator).toHaveBeenCalledTimes(3);
  });

  it("reads nothing for a topic that isn't an image or on a live source", async () => {
    const getBatchIterator = vi.fn(() => messages({}));
    expect(
      await acquireTopicThumbnail(makeSource({ getBatchIterator }), "/odom").thumbnail,
    ).toBeUndefined();
    expect(
      await acquireTopicThumbnail(makeSource({ capabilities: LIVE, getBatchIterator }), TOPIC)
        .thumbnail,
    ).toBeUndefined();
    expect(getBatchIterator).not.toHaveBeenCalled();
  });
});
