// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";

import { MessageEvent } from "@digitalis/suite";
import { createSideStore } from "@digitalis/suite-base/components/Compare/CompareContext";
import { SideView } from "@digitalis/suite-base/components/Compare/sideView";
import { createMessagePipelineStore } from "@digitalis/suite-base/components/MessagePipeline/store";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { Player, PlayerPresence } from "@digitalis/suite-base/players/types";

import { HoldableStore } from "./HoldableStore";

const RECORDING = [PLAYER_CAPABILITIES.playbackControl];
const LIVE: string[] = [];
/** A server that controls the playback and sends each message once */
const LIVE_PLAYBACK = [PLAYER_CAPABILITIES.playbackControl, PLAYER_CAPABILITIES.setSpeed];

const at = (sec: number): Time => ({ sec, nsec: 0 });
const message = (topic: string, sec: number): MessageEvent => ({
  topic,
  receiveTime: at(sec),
  message: { value: sec },
  schemaName: "test/Value",
  sizeInBytes: 8,
});

function setup(capabilities: string[], loadsTopics = capabilities === RECORDING) {
  const getBackfillMessages = vi.fn(async ({ time }: { time: Time }) => [
    message("/other", time.sec),
  ]);
  const getBatchIterator = vi.fn<NonNullable<Player["getBatchIterator"]>>();
  const base = createMessagePipelineStore({
    promisesToWaitForRef: { current: [] },
    initialPlayer: { getBackfillMessages, getBatchIterator } as unknown as Player,
  });
  const onResumed = vi.fn();
  const onNeedsData = vi.fn();
  const store = new HoldableStore(base, { onResumed, onNeedsData });
  const emit = (
    sec: number,
    messages: MessageEvent[],
    lastSeekTime = 1000,
    generation = loadsTopics ? 0 : undefined,
  ) => {
    base.getState().dispatch({
      type: "update-player-state",
      playerState: {
        presence: PlayerPresence.PRESENT,
        progress: {},
        capabilities,
        profile: undefined,
        playerId: "player",
        activeData: {
          messages,
          currentTime: at(sec),
          startTime: at(0),
          endTime: at(100),
          isPlaying: true,
          lastSeekTime,
          subscriptionGeneration: generation,
          speed: 1,
          topics: [],
          topicStats: new Map(),
          datatypes: new Map(),
          totalBytesReceived: 0,
        },
      },
    });
  };
  const shown = () => {
    const { messageEventsBySubscriberId, playerState } = store.getState().public;
    return {
      time: playerState.activeData?.currentTime.sec,
      messages: messageEventsBySubscriberId.get("panel")?.map(({ receiveTime }) => receiveTime.sec),
      seek: playerState.activeData?.lastSeekTime,
    };
  };
  const subscribed = () => [
    ...new Set(base.getState().public.subscriptions.map(({ topic }) => topic)),
  ];
  return {
    base,
    store,
    emit,
    shown,
    subscribed,
    onResumed,
    onNeedsData,
    getBackfillMessages,
    getBatchIterator,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const video = (sec: number, nalType: number, topic = "/video"): MessageEvent => ({
  ...message(topic, sec),
  schemaName: "foxglove.CompressedVideo",
  message: { format: "h264", data: new Uint8Array([0, 0, 0, 1, nalType, 0]), frame_id: "" },
});
const KEY = 0x65;
const DELTA = 0x41;

describe("HoldableStore with a recording", () => {
  it("stands still without listening or reading, and starts over with the current messages", () => {
    // Given
    const { base, store, emit, shown, subscribed, onResumed } = setup(RECORDING);
    const listener = vi.fn();
    store.subscribe(listener);
    store.getState().public.setSubscriptions("panel", [
      { topic: "/a", preloadType: "partial" },
      { topic: "/b", preloadType: "full" },
    ]);
    emit(1, [message("/a", 1)]);

    // When
    store.hold();
    listener.mockClear();
    emit(2, []);

    // Then
    expect(shown()).toEqual({ time: 1, messages: [1], seek: 1000 });
    expect(store.getState().public.playerState.activeData?.isPlaying).toBe(false);
    expect(subscribed()).toEqual(["/b"]);
    expect(base.getState().quietSubscriberCount).toBe(1);
    expect(listener).not.toHaveBeenCalled();

    // When it goes on, it waits for its messages
    vi.advanceTimersByTime(200);
    expect(base.getState().quietSubscriberCount).toBe(0);
    store.resume();
    emit(3, []);
    expect(shown().time).toBe(1);
    expect(onResumed).not.toHaveBeenCalled();
    emit(4, [message("/a", 4)]);

    // Then
    expect(onResumed).toHaveBeenCalledTimes(1);
    expect(shown()).toMatchObject({ time: 4, messages: [4] });
    const { seek } = shown();
    expect(seek).not.toBe(1000);
    emit(5, [message("/a", 5)]);
    expect(shown()).toEqual({ time: 5, messages: [5], seek });
  });

  it("starts over each time it goes on, without a seek in between", () => {
    const { store, emit, shown } = setup(RECORDING);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(1, [message("/a", 1)]);
    const seeks = [shown().seek];
    for (const sec of [2, 3, 4]) {
      store.hold();
      store.resume();
      emit(sec, [message("/a", sec)]);
      seeks.push(shown().seek);
    }
    expect(new Set(seeks).size).toBe(4);
  });

  it("goes on with the real seek time after a seek", () => {
    const { store, emit, shown } = setup(RECORDING);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(1, [message("/a", 1)]);
    store.hold();
    emit(50, [], 2000);
    expect(shown().time).toBe(1);
    store.resume();
    emit(50, [message("/a", 49)], 2000);
    expect(shown()).toEqual({ time: 50, messages: [49], seek: 2000 });
  });

  it("shows the last message of a topic that was preloaded all along", () => {
    const { store, emit, shown } = setup(RECORDING);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a", preloadType: "full" }]);
    emit(1, [message("/a", 1)]);
    store.hold();
    emit(2, [message("/a", 2)]);
    emit(3, []);
    store.resume();
    expect(shown()).toMatchObject({ time: 3, messages: [2] });
  });

  it("waits for the keyframe of a video that another panel plays", () => {
    const { base, store, emit, shown, onResumed } = setup(RECORDING);
    base.getState().public.setSubscriptions("other panel", [{ topic: "/video" }, { topic: "/a" }]);
    store.getState().public.setSubscriptions("panel", [{ topic: "/video" }, { topic: "/a" }]);
    emit(1, [video(1, KEY)]);
    store.hold();
    emit(2, [video(2, DELTA), message("/a", 2)]);
    store.resume();
    emit(3, [video(3, DELTA)]);
    vi.advanceTimersByTime(3000);
    expect(onResumed).not.toHaveBeenCalled();
    expect(shown().time).toBe(1);
    emit(4, [video(4, KEY)]);
    // With the last message of the other topic
    expect(onResumed).toHaveBeenCalledTimes(1);
    expect(shown()).toMatchObject({ time: 4, messages: [2, 4] });
  });

  it("keeps the frames since the keyframe of a video that starts before another one", () => {
    const { base, store, emit, shown, onResumed } = setup(RECORDING);
    const videos = [{ topic: "/v1" }, { topic: "/v2" }];
    base.getState().public.setSubscriptions("other panel", videos);
    store.getState().public.setSubscriptions("panel", videos);
    emit(1, [video(1, KEY, "/v1"), video(1, KEY, "/v2")]);
    store.hold();
    emit(2, [video(2, DELTA, "/v1"), video(2, DELTA, "/v2")]);
    store.resume();
    emit(3, [video(3, KEY, "/v1"), video(3, DELTA, "/v2")]);
    emit(4, [video(4, DELTA, "/v1")]);
    expect(onResumed).not.toHaveBeenCalled();
    emit(5, [video(5, DELTA, "/v1"), video(5, KEY, "/v2")]);
    expect(onResumed).toHaveBeenCalledTimes(1);
    expect(shown().messages).toEqual([3, 4, 5, 5]);
  });

  it("goes on after a while if its topics have no message", () => {
    const { store, emit, shown, onResumed } = setup(RECORDING);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(1, []);
    store.hold();
    emit(2, []);
    store.resume();
    vi.advanceTimersByTime(1000);
    expect(onResumed).toHaveBeenCalledTimes(1);
    expect(shown().time).toBe(2);
  });

  it("waits for a topic of its own when another panel already has the other one", () => {
    const { base, store, emit, shown, onResumed } = setup(RECORDING);
    base.getState().public.setSubscriptions("other panel", [{ topic: "/a" }]);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }, { topic: "/once" }]);
    emit(1, [message("/a", 1), message("/once", 0)]);
    store.hold();
    emit(2, [message("/a", 2)]);
    store.resume();
    emit(3, [message("/a", 3)]);
    expect(onResumed).not.toHaveBeenCalled();
    expect(shown().time).toBe(1);
    emit(4, [message("/once", 0)]);
    expect(onResumed).toHaveBeenCalledTimes(1);
    expect(shown()).toMatchObject({ time: 4, messages: [3, 0] });
  });

  it("goes on once its topics are loaded, also without a message", () => {
    const { base, store, emit, onResumed } = setup(RECORDING);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(1, []);
    store.hold();
    emit(2, []);
    store.resume();
    const { subscriptionGeneration } = base.getState();
    emit(3, [], 1000, subscriptionGeneration - 1);
    expect(onResumed).not.toHaveBeenCalled();
    emit(4, [], 1000, subscriptionGeneration);
    expect(onResumed).toHaveBeenCalledTimes(1);
  });

  it("loads a topic chosen while held as it was at that moment", async () => {
    const { store, emit, shown, subscribed, getBackfillMessages } = setup(RECORDING);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(7, [message("/a", 7)]);
    store.hold();
    emit(9, []);
    store.getState().public.setSubscriptions("panel", [{ topic: "/other" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(getBackfillMessages).toHaveBeenCalledWith(expect.objectContaining({ time: at(7) }));
    expect(shown()).toMatchObject({ time: 7, messages: [7] });
    expect(store.getState().public.playerState.activeData?.messages[0]?.topic).toBe("/other");
    expect(subscribed()).toEqual([]);
  });

  it("loads a video chosen while held from its keyframe on", async () => {
    const { store, emit, shown, getBackfillMessages, getBatchIterator } = setup(RECORDING);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(20, [message("/a", 20)]);
    store.hold();
    getBackfillMessages.mockResolvedValue([video(20, DELTA)]);
    getBatchIterator.mockImplementation(async function* () {
      for (const [sec, type] of [
        [17, DELTA],
        [18, KEY],
        [19, DELTA],
        [20, DELTA],
      ] as const) {
        yield { type: "message-event", msgEvent: video(sec, type) };
      }
    });
    store.getState().public.setSubscriptions("panel", [{ topic: "/video" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(getBatchIterator).toHaveBeenCalledWith("/video", { start: at(10), end: at(20) });
    expect(shown()).toMatchObject({ time: 20, messages: [18, 19, 20] });
  });

  it("waits for the keyframe of one video although another one already has its own", () => {
    const { base, store, emit, shown, onResumed } = setup(RECORDING);
    base.getState().public.setSubscriptions("other panel", [{ topic: "/v2" }]);
    store.getState().public.setSubscriptions("panel", [{ topic: "/v1" }, { topic: "/v2" }]);
    emit(1, [video(1, KEY, "/v1"), video(1, KEY, "/v2")]);
    store.hold();
    emit(2, [video(2, DELTA, "/v2")]);
    store.resume();
    emit(3, [video(3, KEY, "/v1"), video(3, DELTA, "/v2")]);
    expect(onResumed).not.toHaveBeenCalled();
    emit(4, [video(4, KEY, "/v2")]);
    expect(onResumed).toHaveBeenCalledTimes(1);
    expect(shown().messages).toEqual([3, 4]);
  });

  it("waits for the keyframe of its own side's video while recordings are compared", () => {
    const { base, emit } = setup(RECORDING);
    const prefixes = ["/a", "/b"];
    const onResumed = vi.fn();
    const [a, b] = prefixes.map(
      (prefix) =>
        new HoldableStore(createSideStore(base, new SideView(prefix, prefixes)), {
          onResumed: () => onResumed(prefix),
          onNeedsData: vi.fn(),
        }),
    ) as [HoldableStore, HoldableStore];
    base
      .getState()
      .public.setSubscriptions("other panel", [{ topic: "/a/video" }, { topic: "/b/video" }]);
    // Both sides' copies of a panel have the same id
    for (const side of [a, b]) {
      side.getState().public.setSubscriptions("panel", [{ topic: "/video" }]);
    }
    emit(1, [video(1, KEY, "/a/video"), video(1, KEY, "/b/video")]);
    a.hold();
    b.hold();
    emit(2, [video(2, DELTA, "/a/video"), video(2, DELTA, "/b/video")]);
    b.resume();
    a.resume();
    emit(3, [video(3, DELTA, "/a/video"), video(3, DELTA, "/b/video")]);
    expect(onResumed).not.toHaveBeenCalled();
    emit(4, [video(4, KEY, "/a/video")]);
    expect(onResumed.mock.calls).toEqual([["/a"]]);
    emit(5, [video(5, KEY, "/b/video")]);
    expect(onResumed.mock.calls).toEqual([["/a"], ["/b"]]);
  });

  it("does not wait for a video that the panel no longer shows", () => {
    const { base, store, emit, onResumed } = setup(RECORDING);
    base.getState().public.setSubscriptions("other panel", [{ topic: "/video" }]);
    store.getState().public.setSubscriptions("panel", [{ topic: "/video" }]);
    emit(1, [video(1, KEY)]);
    store.hold();
    emit(2, [video(2, DELTA)]);
    store.resume();
    expect(onResumed).not.toHaveBeenCalled();
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(3, [message("/a", 3)]);
    expect(onResumed).toHaveBeenCalledTimes(1);
  });

  it("shows each topic chosen in quick succession while held", async () => {
    const { store, emit, getBackfillMessages } = setup(RECORDING);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(7, [message("/a", 7)]);
    store.hold();
    getBackfillMessages.mockImplementation((async ({ topics }: { topics: Map<string, unknown> }) =>
      [...topics.keys()].map((topic) => message(topic, 7))) as never);
    const frames: (string[] | undefined)[] = [];
    store.subscribe(({ public: { messageEventsBySubscriberId } }) => {
      frames.push(messageEventsBySubscriberId.get("panel")?.map(({ topic }) => topic));
    });
    const { setSubscriptions } = store.getState().public;
    setSubscriptions("panel", [{ topic: "/a" }, { topic: "/b" }]);
    setSubscriptions("panel", [{ topic: "/a" }, { topic: "/b" }, { topic: "/c" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(frames).toEqual([["/b"]]);
    await vi.advanceTimersByTimeAsync(100);
    expect(frames).toEqual([["/b"], ["/c"]]);
  });

  it("stops listening when its panel closes while it is about to go on", () => {
    const { base, store, emit } = setup(RECORDING);
    const subscribe = vi.spyOn(base, "subscribe");
    const unsubscribe = store.subscribe(() => {});
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(1, [message("/a", 1)]);
    store.hold();
    store.resume();
    store.dispose();
    unsubscribe();
    const getState = vi.spyOn(base, "getState");
    emit(2, []);
    // Once by `emit` itself
    expect(subscribe).toHaveBeenCalled();
    expect(getState).toHaveBeenCalledTimes(1);
  });

  it("drops the subscriptions of a panel that closes while held", () => {
    const { store, emit, subscribed } = setup(RECORDING);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a", preloadType: "full" }]);
    emit(1, []);
    store.hold();
    expect(subscribed()).toEqual(["/a"]);
    store.getState().public.setSubscriptions("panel", []);
    expect(subscribed()).toEqual([]);
  });
});

describe("HoldableStore with a live source", () => {
  it("hands over what the panel missed once, in one frame and without a seek", () => {
    // Given
    const { base, store, emit, shown, subscribed, onResumed } = setup(LIVE);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    base.getState().public.setSubscriptions("someone", [{ topic: "/b" }]);
    emit(1, [message("/a", 1)]);

    // When
    store.hold();
    emit(2, [message("/a", 2), message("/b", 2)]);
    emit(3, [message("/a", 3)]);

    // Then
    expect(shown()).toMatchObject({ time: 1, messages: [1] });
    expect(subscribed()).toEqual(["/a", "/b"]);
    store.resume();
    expect(onResumed).toHaveBeenCalledTimes(1);
    expect(shown()).toEqual({ time: 3, messages: [2, 3], seek: 1000 });
    const caughtUp = store.getState().public;

    // A change that brings no frame, e.g. another panel's subscription, keeps the same messages
    base.getState().public.setSubscriptions("someone", [{ topic: "/c" }]);
    const { messageEventsBySubscriberId, playerState } = store.getState().public;
    expect(messageEventsBySubscriberId.get("panel")).toBe(
      caughtUp.messageEventsBySubscriberId.get("panel"),
    );
    expect(playerState.activeData?.messages).toBe(caughtUp.playerState.activeData?.messages);
    emit(4, [message("/a", 4)]);
    expect(shown()).toEqual({ time: 4, messages: [4], seek: 1000 });
  });

  it("asks to go on for a topic it can't get for the held moment", () => {
    const { store, emit, onNeedsData } = setup(LIVE);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(1, [message("/a", 1)]);
    store.hold();
    store.getState().public.setSubscriptions("panel", [{ topic: "/a", fields: ["value"] }]);
    expect(onNeedsData).not.toHaveBeenCalled();
    store.getState().public.setSubscriptions("panel", [{ topic: "/b" }]);
    expect(onNeedsData).toHaveBeenCalledTimes(1);
  });

  it("goes on with the last message of a topic chosen while held", () => {
    const { base, store, emit, shown } = setup(LIVE);
    base.getState().public.setSubscriptions("someone", [{ topic: "/map" }]);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(0, [message("/map", 0)]);
    emit(1, [message("/a", 1)]);
    store.hold();
    emit(2, [message("/a", 2)]);
    store.getState().public.setSubscriptions("panel", [{ topic: "/map" }]);
    store.resume();
    expect(shown()).toMatchObject({ time: 2, messages: [0] });
  });

  it("keeps the last message of a topic chosen while held when a frame comes before it goes on", () => {
    const { base, store, emit, shown } = setup(LIVE);
    base.getState().public.setSubscriptions("someone", [{ topic: "/map" }]);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(0, [message("/map", 0)]);
    store.hold();
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }, { topic: "/map" }]);
    emit(2, [message("/a", 2)]);
    store.resume();
    expect(shown()).toMatchObject({ time: 2, messages: [0, 2] });
  });

  it("stays subscribed to a server that controls the playback but can't send again", () => {
    const { store, emit, shown, subscribed, onNeedsData } = setup(LIVE_PLAYBACK);
    store.getState().public.setSubscriptions("panel", [{ topic: "/map" }, { topic: "/a" }]);
    emit(1, [message("/map", 1)]);
    store.hold();
    expect(subscribed()).toEqual(["/map", "/a"]);
    emit(2, [message("/a", 2)]);
    store
      .getState()
      .public.setSubscriptions("panel", [{ topic: "/map" }, { topic: "/a" }, { topic: "/b" }]);
    expect(onNeedsData).toHaveBeenCalledTimes(1);
    store.resume();
    expect(shown()).toEqual({ time: 2, messages: [2], seek: 1000 });
  });

  it("does not repeat the frame it was held at", () => {
    const { store, emit } = setup(LIVE);
    store.getState().public.setSubscriptions("panel", [{ topic: "/a" }]);
    emit(1, [message("/a", 1)]);
    const shownMessages = () => store.getState().public.messageEventsBySubscriberId.get("panel");
    const before = shownMessages();
    store.hold();
    store.resume();
    expect(shownMessages()).toBe(before);
  });
});
