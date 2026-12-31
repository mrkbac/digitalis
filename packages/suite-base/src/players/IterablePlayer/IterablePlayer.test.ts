/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { compare, fromMillis, fromSec, type Time, toSec } from "@foxglove/rostime";
import { BasicBuilder } from "@lichtblick/test-builders";
import * as _ from "lodash-es";
import type { Mock, MockInstance } from "vitest";

import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import {
  InternalSubscribePayload,
  MessageEvent,
  PlayerPresence,
  PlayerState,
} from "@digitalis/suite-base/players/types";
import { mockTopicSelection } from "@digitalis/suite-base/test/mocks/mockTopicSelection";
import MessageEventBuilder from "@digitalis/suite-base/testing/builders/MessageEventBuilder";
import delay from "@digitalis/suite-base/util/delay";

import {
  GetBackfillMessagesArgs,
  IDeserializedIterableSource,
  ISerializedIterableSource,
  Initialization,
  IteratorResult,
  MessageIteratorArgs,
} from "./IIterableSource";
import { IterablePlayer, SEEK_SHOW_LIMIT_MS } from "./IterablePlayer";

class TestSource implements IDeserializedIterableSource {
  public readonly sourceType = "deserialized";
  public waitForUpdate?: () => Promise<Initialization | undefined>;

  public async initialize(): Promise<Initialization> {
    return {
      start: { sec: 0, nsec: 0 },
      end: { sec: 1, nsec: 0 },
      topics: [],
      topicStats: new Map(),
      profile: undefined,
      alerts: [],
      datatypes: new Map(),
      publishersByTopic: new Map(),
      metadata: [{ name: "metadata1", metadata: { key: "value" } }],
    };
  }

  public async *messageIterator(
    _args: MessageIteratorArgs,
  ): AsyncIterableIterator<Readonly<IteratorResult>> {}

  public async getBackfillMessages(_args: GetBackfillMessagesArgs): Promise<MessageEvent[]> {
    return [];
  }
}

function messageEvent(props: Partial<MessageEvent> = {}): MessageEvent {
  const event = MessageEventBuilder.messageEvent({
    message: undefined,
    sizeInBytes: 0,
    schemaName: BasicBuilder.string(),
    topic: BasicBuilder.string(),
    ...props,
  });
  event.message = props.message;
  delete event.publishTime;
  delete event.topicConfig;
  return event;
}

const defaultTopic = BasicBuilder.string();

type PlayerStateWithoutPlayerId = Omit<PlayerState, "playerId">;

// Testing class used to keep track of expected number of state transitions
class PlayerStateStore {
  public done: Promise<PlayerStateWithoutPlayerId[]>;

  #playerStates: PlayerStateWithoutPlayerId[] = [];
  #expected: number;
  #resolve: (arg0: PlayerStateWithoutPlayerId[]) => void = () => {
    // no-op
  };

  /**
   * @param expected - number of state transitions to be listened to before done is resolved
   */
  public constructor(expected: number) {
    this.#expected = expected;
    this.done = new Promise((resolve) => {
      this.#resolve = resolve;
    });
  }

  // when add is hooked up to the listener each state will be added to the playerStates array
  // when the playerState length reaches the expected number of transitions it will resolve the promise
  // if it exceeds it will throw an error and break the test
  public async add(state: PlayerState): Promise<void> {
    const { playerId: _playerId, ...rest } = state;
    this.#playerStates.push(rest);
    if (this.#playerStates.length === this.#expected) {
      this.#resolve(this.#playerStates);
    }
    if (this.#playerStates.length > this.#expected) {
      const error = new Error(
        `Expected: ${this.#expected} messages, received: ${this.#playerStates.length}`,
      );
      this.done = Promise.reject(error);
      throw error;
    }
  }

  /**
   * reset allows for reinitializing without needing to create and hook up a new instance
   * @param expected - number of state transitions to be listened to before done is resolved
   */
  public reset(expected: number): void {
    this.#expected = expected;
    this.#playerStates = [];
    this.done = new Promise((resolve) => {
      this.#resolve = resolve;
    });
  }
}

describe("IterablePlayer", () => {
  let mockDateNow: MockInstance<(...args: []) => number>;
  beforeEach(() => {
    mockDateNow = vi.spyOn(Date, "now").mockReturnValue(0);
  });
  afterEach(async () => {
    mockDateNow.mockRestore();
  });

  it("calls listener with initial player states", async () => {
    const source = new TestSource();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });
    const store = new PlayerStateStore(4);
    player.setListener(async (state) => {
      await store.add(state);
    });
    const playerStates = await store.done;

    const baseState: PlayerStateWithoutPlayerId = {
      activeData: {
        currentTime: { sec: 0, nsec: 0 },
        startTime: { sec: 0, nsec: 0 },
        endTime: { sec: 1, nsec: 0 },
        datatypes: new Map(),
        isPlaying: false,
        lastSeekTime: 0,
        messages: [],
        totalBytesReceived: 0,
        speed: 1.0,
        topics: [],
        topicStats: new Map(),
        publishedTopics: new Map<string, Set<string>>(),
      },
      alerts: [],
      capabilities: [PLAYER_CAPABILITIES.setSpeed, PLAYER_CAPABILITIES.playbackControl],
      profile: undefined,
      presence: PlayerPresence.INITIALIZING,
      progress: {},
      urlState: {
        sourceId: "test",
        parameters: undefined,
      },
      name: undefined,
    };

    expect(playerStates).toEqual([
      // before initialize
      { ...baseState, activeData: undefined },
      // start delay
      {
        ...baseState,
        presence: PlayerPresence.PRESENT,
      },
      // initial play
      {
        ...baseState,
        presence: PlayerPresence.PRESENT,
        activeData: {
          ...baseState.activeData,
          currentTime: { sec: 0, nsec: 99000000 },
        },
      },
      // idle
      {
        ...baseState,
        presence: PlayerPresence.PRESENT,
        activeData: { ...baseState.activeData, currentTime: { sec: 0, nsec: 99000000 } },
        progress: {
          fullyLoadedFractionRanges: [{ start: 0, end: 0 }],
          messageCache: undefined,
        },
      },
    ]);

    player.close();
    await player.isClosed;
  });

  it("advertises indexed backfill only when the source reports it", async () => {
    for (const indexedBackfill of [true, undefined]) {
      const source = new TestSource();
      const init = await source.initialize();
      vi.spyOn(source, "initialize").mockResolvedValue({ ...init, indexedBackfill });
      const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
      const store = new PlayerStateStore(2);
      player.setListener(async (state) => {
        await store.add(state);
      });
      const states = await store.done;

      expect(states.at(-1)!.capabilities.includes(PLAYER_CAPABILITIES.indexedBackfill)).toBe(
        indexedBackfill === true,
      );
      player.close();
      await player.isClosed;
    }
  });

  it("applies the updates of a source that grows after initialize", async () => {
    // Given a source that grows once after initialize, e.g. while its index is rebuilt
    const source = new TestSource();
    const initial = await source.initialize();
    source.initialize = async () => ({
      ...initial,
      alerts: [{ severity: "info", message: "Indexing" }],
    });
    const grown = { ...initial, end: { sec: 5, nsec: 0 }, alerts: [] };
    const updates: (Initialization | undefined)[] = [grown, undefined];
    let released!: () => void;
    const release = new Promise<void>((resolve) => (released = resolve));
    source.waitForUpdate = async () => {
      await release;
      return updates.shift();
    };
    const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
    const states: PlayerState[] = [];
    player.setListener(async (state) => {
      states.push(state);
    });
    try {
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.endTime).toEqual({ sec: 1, nsec: 0 });
      });
      expect(states.at(-1)?.alerts).toEqual([{ severity: "info", message: "Indexing" }]);

      // When it grows
      released();

      // Then the player shows the new time range and drops the old initialization alerts
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.endTime).toEqual({ sec: 5, nsec: 0 });
      });
      expect(states.at(-1)?.alerts).toEqual([]);
    } finally {
      player.close();
      await player.isClosed;
    }
  });

  it.each([
    { mode: "play", playing: true, name: "keeps playing into the new data when playback ran to" },
    { mode: "pause", playing: false, name: "stays paused when playback was paused at" },
    { mode: "until", playing: false, name: "stays paused when a playUntil limit stopped it at" },
  ] as const)("$name the end of a grown source", async ({ mode, playing }) => {
    // Given a source that grows once, and a player that got to its end by playing, seeking or
    // playing until a limit
    const source = new TestSource();
    const initial = await source.initialize();
    let released!: () => void;
    const release = new Promise<void>((resolve) => (released = resolve));
    const updates: (Initialization | undefined)[] = [{ ...initial, end: { sec: 5, nsec: 0 } }];
    source.waitForUpdate = async () => {
      await release;
      return updates.shift();
    };
    const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
    const states: PlayerState[] = [];
    player.setListener(async (state) => {
      states.push(state);
    });
    try {
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.endTime).toEqual({ sec: 1, nsec: 0 });
      });
      player.seekPlayback({ sec: mode === "until" ? 0 : 1, nsec: mode === "until" ? 900e6 : 0 });
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.currentTime.sec).toBe(mode === "until" ? 0 : 1);
      });
      if (mode === "play") {
        player.startPlayback(); // at the end: it stops there until the source grows
      } else if (mode === "until") {
        player.playUntil({ sec: 1, nsec: 0 });
      }
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.currentTime).toEqual({ sec: 1, nsec: 0 });
        expect(states.at(-1)?.activeData?.isPlaying).toBe(false);
      });

      // When it grows
      released();

      // Then playback follows the new data only if it was playing
      await vi.waitFor(() => {
        const activeData = states.at(-1)?.activeData;
        expect(activeData?.endTime).toEqual({ sec: 5, nsec: 0 });
        expect(activeData?.isPlaying).toBe(playing);
        // playing moves past the old end; paused stays on it
        expect(activeData && toSec(activeData.currentTime) > 1).toBe(playing);
      });
    } finally {
      player.close();
      await player.isClosed;
    }
  });

  it("ignores playing until a time that is already reached", async () => {
    const player = new IterablePlayer({
      source: new TestSource(),
      enablePreload: false,
      sourceId: "test",
    });
    const states: PlayerState[] = [];
    player.setListener(async (state) => {
      states.push(state);
    });
    try {
      await vi.waitFor(() => {
        expect(states.at(-1)?.presence).toBe(PlayerPresence.PRESENT);
      });
      player.seekPlayback(fromSec(0.5));
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.currentTime).toEqual(fromSec(0.5));
      });

      player.playUntil(fromSec(0.5));
      player.playUntil(fromSec(0.4));
      // Still accepts a later time
      player.playUntil(fromSec(0.7));

      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.currentTime).toEqual(fromSec(0.7));
        expect(states.at(-1)?.activeData?.isPlaying).toBe(false);
      });
    } finally {
      player.close();
      await player.isClosed;
    }
  });

  it("plays until a time in one update however slow the speed, with every message on the way", async () => {
    const source = new TestSource();
    const times = [0.1, 0.4, 0.9];
    source.messageIterator = async function* () {
      for (const sec of times) {
        const msgEvent = messageEvent({ topic: "/a", receiveTime: fromSec(sec) });
        yield { type: "message-event", msgEvent };
      }
    };
    const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
    player.setSubscriptions([{ topic: "/a" }]);
    player.setPlaybackSpeed(0.01);
    const states: PlayerState[] = [];
    player.setListener(async (state) => {
      states.push(state);
    });
    try {
      await vi.waitFor(() => {
        expect(states.at(-1)?.presence).toBe(PlayerPresence.PRESENT);
      });
      player.seekPlayback(fromSec(0));
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.currentTime).toEqual(fromSec(0));
      });
      states.length = 0;
      player.playUntil(fromSec(0.9));
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.currentTime).toEqual(fromSec(0.9));
        expect(states.at(-1)?.activeData?.isPlaying).toBe(false);
      });
      const updates = states
        .map(({ activeData }) => activeData?.messages.map((msg) => toSec(msg.receiveTime)) ?? [])
        .filter((messages) => messages.length > 0);
      expect(updates).toEqual([times]);
    } finally {
      player.close();
      await player.isClosed;
    }
  });

  it("loads the current moment again when an update may have moved every message", async () => {
    // Given a paused player and a source whose update moves its messages (e.g. a compared
    // recording moved in time), so it reports no known changed ranges
    const source = new TestSource();
    const initial = await source.initialize();
    let released!: () => void;
    const release = new Promise<void>((resolve) => (released = resolve));
    const updates: (Initialization | undefined)[] = [{ ...initial }];
    source.waitForUpdate = async () => {
      await release;
      return updates.shift();
    };
    const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
    const states: PlayerState[] = [];
    player.setListener(async (state) => {
      states.push(state);
    });
    try {
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.endTime).toEqual({ sec: 1, nsec: 0 });
      });
      player.seekPlayback({ sec: 0, nsec: 500e6 });
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.currentTime).toEqual({ sec: 0, nsec: 500e6 });
        expect(states.at(-1)?.activeData?.isPlaying).toBe(false);
      });
      const seekTime = states.at(-1)!.activeData!.lastSeekTime;

      // When the update arrives
      mockDateNow.mockReturnValue(1);
      released();

      // Then it seeks to the playhead again: panels drop the old messages and get the new ones
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.lastSeekTime).not.toBe(seekTime);
        expect(states.at(-1)?.activeData?.lastSeekTime).toBe(1);
        expect(states.at(-1)?.activeData?.isPlaying).toBe(false);
      });
    } finally {
      player.close();
      await player.isClosed;
    }
  });

  it("seeks again when an update that may move every message lands during a seek", async () => {
    // Given a paused player whose playback read is held, so a seek waits for it to stop while
    // it resets the playback iterator
    const source = new TestSource();
    const initial = await source.initialize();
    const iterate = source.messageIterator.bind(source);
    let reading!: () => void;
    const firstReadStarted = new Promise<void>((resolve) => (reading = resolve));
    let finishRead!: () => void;
    const firstReadGate = new Promise<void>((resolve) => (finishRead = resolve));
    let reads = 0;
    source.messageIterator = async function* (args) {
      reads++;
      if (reads === 1) {
        reading();
        await firstReadGate;
      }
      yield* iterate(args);
    };
    let sendUpdate!: () => void;
    const updateSent = new Promise<void>((resolve) => (sendUpdate = resolve));
    const updates: (Initialization | undefined)[] = [{ ...initial }];
    source.waitForUpdate = async () => {
      await updateSent;
      return updates.shift();
    };
    const backfill = vi.spyOn(source, "getBackfillMessages");
    const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
    player.setSubscriptions([{ topic: "/example" }]);
    player.setListener(async () => {});
    try {
      // A first seek starts the playback read that is held; a second one waits for it to stop
      player.seekPlayback({ sec: 0, nsec: 200e6 });
      await firstReadStarted;
      const before = backfill.mock.calls.length;
      player.seekPlayback({ sec: 0, nsec: 500e6 });
      await vi.waitFor(() => {
        expect(backfill).toHaveBeenCalledTimes(before + 1);
      });

      // When the update lands while the seek waits for the held read, and the read then ends
      sendUpdate();
      await new Promise((resolve) => setTimeout(resolve, 10));
      finishRead();

      // Then the seek reads the messages at its target again
      await vi.waitFor(() => {
        expect(backfill).toHaveBeenCalledTimes(before + 2);
      });
      expect(backfill.mock.calls.at(-1)?.[0].time).toEqual({ sec: 0, nsec: 500e6 });
    } finally {
      finishRead();
      player.close();
      await player.isClosed;
    }
  });

  it("restarts the first read when the source grows during it", async () => {
    // Given a source whose first read is still running when it grows
    const source = new TestSource();
    const initial = await source.initialize();
    const iterate = source.messageIterator.bind(source);
    let reading!: () => void;
    const firstReadStarted = new Promise<void>((resolve) => (reading = resolve));
    let finishRead!: () => void;
    const firstReadGate = new Promise<void>((resolve) => (finishRead = resolve));
    let reads = 0;
    source.messageIterator = async function* (args) {
      reads++;
      if (reads === 1) {
        reading();
        await firstReadGate;
      }
      yield* iterate(args);
    };
    const updates: (Initialization | undefined)[] = [
      { ...initial, end: { sec: 5, nsec: 0 } },
      undefined,
    ];
    source.waitForUpdate = async () => {
      await firstReadStarted;
      return updates.shift();
    };
    const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
    player.setSubscriptions([{ topic: "/example" }]); // without one the player reads nothing
    const states: PlayerState[] = [];
    player.setListener(async (state) => {
      states.push(state);
    });
    try {
      // When the update lands during the first read, and that read then finishes
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.endTime).toEqual({ sec: 5, nsec: 0 });
      });
      finishRead();

      // Then playback gets a new iterator that reads up to the new end
      await vi.waitFor(() => {
        expect(reads).toBe(2);
      });

      // And a quick look loads the whole moment: the update may have brought older messages
      await new Promise((resolve) => setTimeout(resolve, 10));
      const backfill = vi.spyOn(source, "getBackfillMessages");
      player.setSubscriptions([{ topic: "/example" }, { topic: "/other" }], undefined, {
        load: "missing",
      });
      await vi.waitFor(() => {
        expect(backfill).toHaveBeenCalled();
      });
      expect([...backfill.mock.calls[0]![0].topics.keys()]).toEqual(["/example", "/other"]);
    } finally {
      finishRead(); // a failed wait above must not leave the read, and so close(), blocked
      player.close();
      await player.isClosed;
    }
  });

  it("should return backfill messages from the iterable source when requested", async () => {
    // GIVEN - a source that can resolve backfill messages for a topic
    const source = new TestSource();
    const topic = BasicBuilder.string();
    const backfillMessage = messageEvent({
      topic,
      receiveTime: { sec: 0, nsec: 1 },
    });
    const getBackfillMessagesSpy = vi
      .spyOn(source, "getBackfillMessages")
      .mockResolvedValue([backfillMessage]);
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });
    const ready = Promise.withResolvers<void>();
    player.setListener(async (state) => {
      if (state.activeData) {
        ready.resolve();
      }
    });

    // Wait until initialization has populated the message range source.
    await ready.promise;

    // WHEN - asking the player for a point-in-time backfill lookup
    const result = await player.getBackfillMessages({
      topics: new Map([[topic, { topic }]]),
      time: fromSec(1),
    });

    // THEN - the player delegates to the source and returns the matching messages
    expect(getBackfillMessagesSpy).toHaveBeenCalledWith({
      topics: new Map([[topic, { topic }]]),
      time: fromSec(1),
    });
    expect(result).toEqual([backfillMessage]);

    player.close();
    await player.isClosed;
  });

  it("should return no backfill messages before the range source is initialized", async () => {
    // GIVEN - a player whose asynchronous initialization has not completed
    const source = new TestSource();
    const sentinelMessage = messageEvent({ topic: "sentinel" });
    vi.spyOn(source, "getBackfillMessages").mockResolvedValue([sentinelMessage]);
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });
    const topic = BasicBuilder.string();

    // WHEN - requesting a point-in-time backfill lookup immediately
    const result = await player.getBackfillMessages({
      topics: new Map([[topic, { topic }]]),
      time: fromSec(1),
    });

    // THEN - the player reports that there are no available messages yet
    expect(result).toEqual([]);

    player.close();
    await player.isClosed;
  });

  it("when seeking during a seek backfill, shows it and starts another seek after it", async () => {
    const source = new TestSource();
    const topic = BasicBuilder.string();
    const schemaName = BasicBuilder.string();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });
    const store = new PlayerStateStore(4);
    player.setSubscriptions([{ topic }]);
    player.setListener(async (state) => {
      await store.add(state);
    });

    // Wait for initial setup
    await store.done;

    // Reset store to get state from the seeks
    store.reset(3);

    // replace the message iterator with our own implementation
    // This implementation performs a seekPlayback during backfill.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const originalMethod = source.getBackfillMessages;
    source.getBackfillMessages = async function () {
      // Set a new backfill method and initiate another seek
      source.getBackfillMessages = async function () {
        source.getBackfillMessages = originalMethod;
        return [messageEvent({ topic, receiveTime: { sec: 0, nsec: 1 }, schemaName })];
      };

      player.seekPlayback({ sec: 0, nsec: 1 });
      return [];
    };

    // starts a seek backfill
    player.seekPlayback({ sec: 0, nsec: 0 });

    const playerStates = await store.done;

    const baseState: PlayerStateWithoutPlayerId = {
      activeData: {
        currentTime: { sec: 0, nsec: 1 },
        startTime: { sec: 0, nsec: 0 },
        endTime: { sec: 1, nsec: 0 },
        datatypes: new Map(),
        isPlaying: false,
        lastSeekTime: 0,
        messages: [],
        totalBytesReceived: 0,
        speed: 1.0,
        topics: [],
        topicStats: new Map(),
        publishedTopics: new Map<string, Set<string>>(),
      },
      alerts: [],
      capabilities: [PLAYER_CAPABILITIES.setSpeed, PLAYER_CAPABILITIES.playbackControl],
      profile: undefined,
      presence: PlayerPresence.PRESENT,
      progress: {
        fullyLoadedFractionRanges: [{ start: 0, end: 1 }],
        messageCache: undefined,
      },
      urlState: {
        sourceId: "test",
        parameters: undefined,
      },
      name: undefined,
    };

    const withMessages: PlayerStateWithoutPlayerId = {
      ...baseState,
      activeData: {
        ...baseState.activeData!,
        currentTime: { sec: 0, nsec: 1 },
        messages: [messageEvent({ topic, receiveTime: { sec: 0, nsec: 1 }, schemaName })],
      },
    };

    const firstSeek: PlayerStateWithoutPlayerId = {
      ...baseState,
      activeData: { ...baseState.activeData!, currentTime: { sec: 0, nsec: 0 } },
    };

    // The second seek lets the first one finish.
    // The state order:
    // 1. a state update showing the first seek
    // 2. a state update completing the second seek
    // 3. a state update for moving to idle
    // Each seek has a seek time of its own, though the clock stands still
    const seekedAt = (
      state: PlayerStateWithoutPlayerId,
      lastSeekTime: number,
    ): PlayerStateWithoutPlayerId => ({
      ...state,
      activeData: { ...state.activeData!, lastSeekTime },
    });
    expect(playerStates).toEqual([
      seekedAt(firstSeek, 1),
      seekedAt(withMessages, 2),
      seekedAt(baseState, 2),
    ]);

    player.close();
    await player.isClosed;
  });

  it("seeking back to the current time cancels a pending seek", async () => {
    const source = new TestSource();
    const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
    const states: PlayerState[] = [];
    player.setSubscriptions([{ topic: BasicBuilder.string() }]);
    player.setListener(async (state) => {
      states.push(state);
    });
    // Initialized and idle at the start
    await vi.waitFor(() => {
      expect(states.at(-1)?.activeData?.currentTime).toBeDefined();
      expect(states).toHaveLength(4);
    });
    const initial = states.at(-1)?.activeData;
    const current = initial!.currentTime;

    // Seek emits stamp the time; a later clock tells the winning seek's emit apart
    const seekClock = (initial?.lastSeekTime ?? 0) + 1000;
    const now = vi.spyOn(Date, "now").mockReturnValue(seekClock);
    // While the seek away is loading, the user seeks back to where playback still is
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const originalMethod = source.getBackfillMessages;
    source.getBackfillMessages = async function (args) {
      source.getBackfillMessages = originalMethod;
      player.seekPlayback(current);
      return await originalMethod.call(source, args);
    };
    player.seekPlayback({ sec: 0, nsec: 500_000_000 });

    // The seek that wins emits a new seek time, after the one of the seek away that was shown
    await vi.waitFor(() => {
      expect(states.at(-1)?.activeData?.lastSeekTime).toBe(seekClock + 1);
    });
    expect(states.at(-1)?.activeData?.currentTime).toEqual(current);
    now.mockRestore();

    player.close();
    await player.isClosed;
  });

  describe("seeks that arrive while a seek is loading", () => {
    type Call = {
      time: Time;
      abort: AbortSignal | undefined;
      done: PromiseWithResolvers<MessageEvent[]>;
    };

    // A paused player whose backfill reads are held until the test settles them
    async function setup(configure?: (source: TestSource) => void) {
      const source = new TestSource();
      configure?.(source);
      const topic = BasicBuilder.string();
      const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
      const states: PlayerState[] = [];
      // While set, the listener does not return: later states wait behind the one it holds
      const listenerHold: { until?: Promise<void> } = {};
      player.setSubscriptions([{ topic }]);
      player.setListener(async (state) => {
        states.push(state);
        await listenerHold.until;
      });
      await vi.waitFor(() => {
        expect(states).toHaveLength(4);
      });
      const calls: Call[] = [];
      source.getBackfillMessages = async (args) => {
        const done = Promise.withResolvers<MessageEvent[]>();
        calls.push({ time: args.time, abort: args.abortSignal, done });
        args.abortSignal?.addEventListener("abort", () => {
          done.reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
        return await done.promise;
      };
      const at = (nsec: number) => messageEvent({ topic, receiveTime: { sec: 0, nsec } });
      return { player, states, calls, at, listenerHold };
    }

    it("shows the loading seek, then loads only the newest position", async () => {
      const { player, states, calls, at } = await setup();

      // Given a seek that is loading while the timeline is dragged on
      player.seekPlayback({ sec: 0, nsec: 100e6 });
      await vi.waitFor(() => {
        expect(calls).toHaveLength(1);
      });
      player.seekPlayback({ sec: 0, nsec: 200e6 });
      player.seekPlayback({ sec: 0, nsec: 300e6 });
      expect(calls[0]?.abort?.aborted).toBe(false);

      // When its messages arrive
      const first = at(100e6);
      calls[0]?.done.resolve([first]);

      // Then they are shown at its position, and the newest position loads next
      await vi.waitFor(() => {
        expect(calls).toHaveLength(2);
      });
      expect(calls[1]?.time).toEqual({ sec: 0, nsec: 300e6 });
      const shown = states.find((state) => state.activeData?.messages[0] === first);
      expect(shown?.activeData?.currentTime).toEqual({ sec: 0, nsec: 100e6 });
      expect(shown?.presence).toBe(PlayerPresence.PRESENT);

      const last = at(300e6);
      calls[1]?.done.resolve([last]);
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.currentTime).toEqual({ sec: 0, nsec: 300e6 });
        expect(states.some((state) => state.activeData?.messages[0] === last)).toBe(true);
      });
      expect(calls).toHaveLength(2);

      player.close();
      await player.isClosed;
    });

    it("stops a seek that newer ones have waited on for too long", async () => {
      const { player, states, calls, at } = await setup();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        // Given a seek that stalls while the timeline is dragged on
        player.seekPlayback({ sec: 0, nsec: 100e6 });
        await vi.waitFor(() => {
          expect(calls).toHaveLength(1);
        });
        player.seekPlayback({ sec: 0, nsec: 200e6 });
        await vi.advanceTimersByTimeAsync(SEEK_SHOW_LIMIT_MS / 2);
        expect(calls[0]?.abort?.aborted).toBe(false);

        // When it has held the newer seek up for the limit
        await vi.advanceTimersByTimeAsync(SEEK_SHOW_LIMIT_MS / 2);

        // Then it is stopped and the newer position loads
        expect(calls[0]?.abort?.aborted).toBe(true);
        await vi.waitFor(() => {
          expect(calls).toHaveLength(2);
        });
        expect(calls[1]?.time).toEqual({ sec: 0, nsec: 200e6 });
        const last = at(200e6);
        calls[1]?.done.resolve([last]);
        await vi.waitFor(() => {
          expect(states.some((state) => state.activeData?.messages[0] === last)).toBe(true);
        });
        expect(states.some((state) => state.presence === PlayerPresence.ERROR)).toBe(false);
      } finally {
        vi.useRealTimers();
      }

      player.close();
      await player.isClosed;
    });

    it("stops the loading seek when the source's messages move", async () => {
      const update = Promise.withResolvers<Initialization | undefined>();
      const { player, states, calls, at } = await setup((source) => {
        const updates = [update.promise];
        source.waitForUpdate = async () => await (updates.shift() ?? new Promise(() => {}));
      });

      // Given a loading seek that a newer one waits on
      player.seekPlayback({ sec: 0, nsec: 100e6 });
      await vi.waitFor(() => {
        expect(calls).toHaveLength(1);
      });
      player.seekPlayback({ sec: 0, nsec: 200e6 });
      expect(calls[0]?.abort?.aborted).toBe(false);

      // When any message of the source may have moved
      update.resolve(await new TestSource().initialize());

      // Then the loading seek is stopped well before its time limit, and only the newer one shows
      await vi.waitFor(
        () => {
          expect(calls[0]?.abort?.aborted).toBe(true);
        },
        { timeout: SEEK_SHOW_LIMIT_MS / 4 },
      );
      await vi.waitFor(() => {
        expect(calls).toHaveLength(2);
      });
      expect(calls[1]?.time).toEqual({ sec: 0, nsec: 200e6 });
      const last = at(200e6);
      calls[1]?.done.resolve([last]);
      await vi.waitFor(() => {
        expect(states.some((state) => state.activeData?.messages[0] === last)).toBe(true);
      });
      expect(states.some((state) => state.presence === PlayerPresence.ERROR)).toBe(false);

      player.close();
      await player.isClosed;
    });

    it("gives the shown seek and the one after it different seek times", async () => {
      const { player, states, calls, at } = await setup();
      const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
      try {
        player.seekPlayback({ sec: 0, nsec: 100e6 });
        await vi.waitFor(() => {
          expect(calls).toHaveLength(1);
        });
        player.seekPlayback({ sec: 0, nsec: 200e6 });
        const first = at(100e6);
        calls[0]?.done.resolve([first]);
        await vi.waitFor(() => {
          expect(calls).toHaveLength(2);
        });
        const last = at(200e6);
        calls[1]?.done.resolve([last]);
        await vi.waitFor(() => {
          expect(states.some((state) => state.activeData?.messages[0] === last)).toBe(true);
        });

        const seekTimeOf = (message: MessageEvent) =>
          states.find((state) => state.activeData?.messages[0] === message)?.activeData
            ?.lastSeekTime;
        expect(seekTimeOf(first)).toBeDefined();
        expect(seekTimeOf(last)).not.toBe(seekTimeOf(first));
      } finally {
        now.mockRestore();
      }

      player.close();
      await player.isClosed;
    });

    it("shows the loading seek when the listener is slow to take it", async () => {
      const { player, states, calls, at, listenerHold } = await setup();
      const release = Promise.withResolvers<void>();

      // Given a listener that is busy when the loading seek's messages arrive
      listenerHold.until = release.promise;
      player.seekPlayback({ sec: 0, nsec: 100e6 });
      await vi.waitFor(() => {
        expect(calls).toHaveLength(1);
      });
      player.seekPlayback({ sec: 0, nsec: 200e6 });
      const held = states.length;
      await vi.waitFor(() => {
        expect(states.length).toBeGreaterThan(held);
      });
      const first = at(100e6);
      calls[0]?.done.resolve([first]);
      await vi.waitFor(() => {
        expect(calls).toHaveLength(2);
      });

      // When the newer seek has loaded for longer than its "still loading" notice takes
      await delay(150);
      listenerHold.until = undefined;
      release.resolve();

      // Then the messages are still shown
      await vi.waitFor(() => {
        expect(states.some((state) => state.activeData?.messages[0] === first)).toBe(true);
      });
      calls[1]?.done.resolve([]);

      player.close();
      await player.isClosed;
    });

    it("stops a loading seek at once for a seek that follows it late", async () => {
      const { player, calls } = await setup();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        // Given a seek that has been loading for longer than the limit
        player.seekPlayback({ sec: 0, nsec: 100e6 });
        await vi.waitFor(() => {
          expect(calls).toHaveLength(1);
        });
        await vi.advanceTimersByTimeAsync(SEEK_SHOW_LIMIT_MS);
        expect(calls[0]?.abort?.aborted).toBe(false);

        // When another seek arrives
        player.seekPlayback({ sec: 0, nsec: 200e6 });

        // Then the first is stopped without waiting
        expect(calls[0]?.abort?.aborted).toBe(true);
        await vi.waitFor(() => {
          expect(calls).toHaveLength(2);
        });
        calls[1]?.done.resolve([]);
      } finally {
        vi.useRealTimers();
      }

      player.close();
      await player.isClosed;
    });
  });

  it("while playing, seek keeps the cursor parked until the seek emit is released", async () => {
    const source = new TestSource();
    const topic = BasicBuilder.string();
    const schemaName = BasicBuilder.string();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });

    player.setSubscriptions([{ topic }]);

    const initialStore = new PlayerStateStore(4);
    const playingStarted = Promise.withResolvers<void>();
    const seekEmitEntered = Promise.withResolvers<void>();
    const releaseSeekEmit = Promise.withResolvers<void>();
    const resumedAfterSeekEmit = Promise.withResolvers<void>();

    let initialized = false;
    let inSeekEmit = false;
    let postInitStateCount = 0;
    let resumedCurrentNs: number | undefined;

    source.getBackfillMessages = async (args: GetBackfillMessagesArgs): Promise<MessageEvent[]> => {
      return [messageEvent({ topic, receiveTime: args.time, schemaName })];
    };

    player.setListener(async (state) => {
      if (!initialized) {
        await initialStore.add(state);
        return;
      }

      postInitStateCount += 1;

      if (state.activeData?.isPlaying === true) {
        playingStarted.resolve();
      }

      const messageNs = state.activeData?.messages[0]?.receiveTime.nsec;
      if (!inSeekEmit && messageNs === 1) {
        inSeekEmit = true;
        seekEmitEntered.resolve();
        await releaseSeekEmit.promise;
      }

      if (inSeekEmit && messageNs !== 1 && state.activeData?.currentTime.nsec != undefined) {
        resumedCurrentNs = state.activeData.currentTime.nsec;
        resumedAfterSeekEmit.resolve();
      }
    });

    await initialStore.done;
    initialized = true;

    player.startPlayback();
    await playingStarted.promise;

    player.seekPlayback({ sec: 0, nsec: 1 });
    await seekEmitEntered.promise;

    const stateCountWhileParked = postInitStateCount;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(postInitStateCount).toBe(stateCountWhileParked);

    releaseSeekEmit.resolve();
    await resumedAfterSeekEmit.promise;
    expect(resumedCurrentNs).toBeDefined();
    expect(resumedCurrentNs!).toBeGreaterThan(1);

    player.close();
    await player.isClosed;
  });

  describe("expandBackfill hook", () => {
    const topic = BasicBuilder.string();
    const schemaName = BasicBuilder.string();
    const raw = messageEvent({ topic, receiveTime: { sec: 0, nsec: 1 }, schemaName });
    const extra = messageEvent({
      topic,
      receiveTime: { sec: 0, nsec: 0 },
      schemaName,
    });

    it("invokes the hook with the raw backfill and emits its expanded result", async () => {
      const source = new TestSource();
      source.getBackfillMessages = async () => [raw];

      const expandBackfill = vi.fn(async (messages: MessageEvent[]) => [extra, ...messages]);

      const player = new IterablePlayer({
        source,
        enablePreload: false,
        sourceId: "test",
        expandBackfill,
      });
      const store = new PlayerStateStore(4);
      player.setSubscriptions([{ topic }]);
      player.setListener(async (state) => {
        await store.add(state);
      });
      await store.done;

      store.reset(2);
      player.seekPlayback({ sec: 0, nsec: 1 });
      const playerStates = await store.done;

      expect(expandBackfill).toHaveBeenCalledTimes(1);
      expect(expandBackfill.mock.calls[0]![0]).toEqual([raw]);

      const seekState = playerStates.find((s) => (s.activeData?.messages.length ?? 0) > 0);
      expect(seekState?.activeData?.messages).toEqual([extra, raw]);

      player.close();
      await player.isClosed;
    });

    it("passes the raw backfill through unchanged when no hook is supplied", async () => {
      const source = new TestSource();
      source.getBackfillMessages = async () => [raw];

      const player = new IterablePlayer({
        source,
        enablePreload: false,
        sourceId: "test",
      });
      const store = new PlayerStateStore(4);
      player.setSubscriptions([{ topic }]);
      player.setListener(async (state) => {
        await store.add(state);
      });
      await store.done;

      store.reset(2);
      player.seekPlayback({ sec: 0, nsec: 1 });
      const playerStates = await store.done;

      const seekState = playerStates.find((s) => (s.activeData?.messages.length ?? 0) > 0);
      expect(seekState?.activeData?.messages).toEqual([raw]);

      player.close();
      await player.isClosed;
    });
  });

  it("sets buffering presence when backfill takes too long", async () => {
    const source = new TestSource();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });
    const store = new PlayerStateStore(4);
    player.setSubscriptions([{ topic: defaultTopic }]);
    player.setListener(async (state) => {
      await store.add(state);
    });

    // Wait for initial setup
    await store.done;

    // Reset store to get state from the seeks
    store.reset(3);

    // replace the message iterator with our own implementation
    source.getBackfillMessages = async function () {
      mockDateNow = vi.spyOn(Date, "now").mockReturnValue(1);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      mockDateNow = vi.spyOn(Date, "now").mockReturnValue(2);
      return [];
    };

    // starts a seek backfill
    player.seekPlayback({ sec: 0, nsec: 0 });

    const playerStates = await store.done;

    const baseState: PlayerStateWithoutPlayerId = {
      activeData: {
        currentTime: { sec: 0, nsec: 0 },
        startTime: { sec: 0, nsec: 0 },
        endTime: { sec: 1, nsec: 0 },
        datatypes: new Map(),
        isPlaying: false,
        lastSeekTime: 2,
        messages: [],
        totalBytesReceived: 0,
        speed: 1.0,
        topics: [],
        topicStats: new Map(),
        publishedTopics: new Map<string, Set<string>>(),
      },
      alerts: [],
      capabilities: [PLAYER_CAPABILITIES.setSpeed, PLAYER_CAPABILITIES.playbackControl],
      profile: undefined,
      presence: PlayerPresence.PRESENT,
      progress: {
        fullyLoadedFractionRanges: [{ start: 0, end: 1 }],
        messageCache: undefined,
      },
      urlState: {
        sourceId: "test",
        parameters: undefined,
      },
      name: undefined,
    };

    const bufferingState: PlayerStateWithoutPlayerId = {
      ...baseState,
      presence: PlayerPresence.BUFFERING,
      activeData: {
        ...baseState.activeData!,
        lastSeekTime: 0,
      },
    };

    // The first seek is interrupted by the second seek.
    // The state order:
    // 1. a state update completing the second seek
    // 1. a state update for moving to idle
    expect(playerStates).toEqual([bufferingState, baseState, baseState]);

    player.close();
    await player.isClosed;
  });

  it("startPlayback emits when seek-backfill state is active", async () => {
    const source = new TestSource();
    const topic = BasicBuilder.string();
    const schemaName = BasicBuilder.string();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });
    const store = new PlayerStateStore(4);
    player.setSubscriptions([{ topic }]);
    player.setListener(async (state) => {
      await store.add(state);
    });

    // Wait for initial setup
    await store.done;

    const origMsgIterator = source.messageIterator.bind(source);
    source.messageIterator = async function* messageIterator(
      _args: MessageIteratorArgs,
    ): AsyncIterableIterator<Readonly<IteratorResult>> {
      source.messageIterator = origMsgIterator;

      yield {
        type: "message-event",
        msgEvent: messageEvent({
          topic,
          receiveTime: { sec: 0, nsec: 99000001 },
          schemaName,
        }),
      };
    };

    const backfillStarted = Promise.withResolvers<void>();

    let resolveBackfill: (value?: unknown) => void = () => {};
    const backfillPromise = new Promise((resolve) => {
      resolveBackfill = resolve;
    });
    // replace the message iterator with our own implementation
    // This implementation performs a seekPlayback during backfill.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const originalMethod = source.getBackfillMessages;
    source.getBackfillMessages = async function () {
      source.getBackfillMessages = originalMethod;
      backfillStarted.resolve();
      await backfillPromise;
      return [messageEvent({ topic, receiveTime: { sec: 0, nsec: 1 }, schemaName })];
    };

    // Reset store to get state from the seeks
    store.reset(1);
    const getIsPlaying = (state: PlayerStateWithoutPlayerId) => state.activeData?.isPlaying;
    // starts a seek backfill does not emit unless it takes too long or it finishes
    player.seekPlayback({ sec: 1, nsec: 0 });
    await backfillStarted.promise;
    // emits state
    let playerStates = await store.done;
    expect(playerStates.map(getIsPlaying)).toEqual([false]);
    store.reset(1);
    player.startPlayback();

    playerStates = await store.done;
    expect(playerStates.map(getIsPlaying)).toEqual([true]);
    // emits state when backfill is finished
    store.reset(1);
    resolveBackfill();

    playerStates = await store.done;
    expect(playerStates.map(getIsPlaying)).toEqual([true]);

    player.close();
    await player.isClosed;
  });

  it("honors startPlayback() called before the initial start-play finishes", async () => {
    // Regression test: calling startPlayback() as soon as presence turns PRESENT (which can
    // happen while the player is still in "initialize"/"start-play", before it ever reaches
    // "idle" for the first time) must not be silently dropped once start-play completes.

    const source = new TestSource();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });

    let didStartEarly = false;
    const reachedEnd = Promise.withResolvers<void>();
    player.setListener(async (state) => {
      if (!didStartEarly && state.presence === PlayerPresence.PRESENT && state.activeData) {
        didStartEarly = true;
        // Fires while the player is still mid-"initialize", well before "start-play" completes.
        player.startPlayback();
        return;
      }

      if (state.activeData && _.isEqual(state.activeData.currentTime, state.activeData.endTime)) {
        reachedEnd.resolve();
      }
    });

    const timedOut = Symbol("timedOut");
    const result = await Promise.race([
      reachedEnd.promise.then(() => "reachedEnd"),
      new Promise((resolve) => {
        setTimeout(() => {
          resolve(timedOut);
        }, 1000);
      }),
    ]);

    expect(result).toBe("reachedEnd");

    player.close();
    await player.isClosed;
  });

  it("pausePlayback emits when seek-backfill state is active", async () => {
    const source = new TestSource();
    const topic = BasicBuilder.string();
    const schemaName = BasicBuilder.string();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });
    const store = new PlayerStateStore(4);
    player.setSubscriptions([{ topic }]);
    player.setListener(async (state) => {
      await store.add(state);
    });

    // Wait for initial setup
    await store.done;
    // Reset store to get state from the seeks

    const origMsgIterator = source.messageIterator.bind(source);
    source.messageIterator = async function* messageIterator(
      _args: MessageIteratorArgs,
    ): AsyncIterableIterator<Readonly<IteratorResult>> {
      source.messageIterator = origMsgIterator;

      yield {
        type: "message-event",
        msgEvent: messageEvent({
          topic,
          receiveTime: { sec: 0, nsec: 99000001 },
          schemaName,
        }),
      };
    };

    let resolveBackfill: (value?: unknown) => void = () => {};
    const backfillPromise = new Promise((resolve) => {
      resolveBackfill = resolve;
    });

    const backfillStarted = Promise.withResolvers<void>();
    // replace the message iterator with our own implementation
    // This implementation performs a seekPlayback during backfill.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const originalMethod = source.getBackfillMessages;
    source.getBackfillMessages = async function () {
      source.getBackfillMessages = originalMethod;
      backfillStarted.resolve();
      await backfillPromise;
      return [messageEvent({ topic, receiveTime: { sec: 0, nsec: 1 }, schemaName })];
    };
    store.reset(1);
    // emit state
    player.startPlayback();

    const getIsPlaying = (state: PlayerStateWithoutPlayerId) => state.activeData?.isPlaying;
    let playerStates = await store.done;
    expect(playerStates.map(getIsPlaying)).toEqual([true]);

    store.reset(1);
    // starts a seek backfill does not emit unless it takes too long or it finishes
    player.seekPlayback({ sec: 1, nsec: 0 });
    await backfillStarted.promise;

    playerStates = await store.done;
    expect(playerStates.map(getIsPlaying)).toEqual([true]);

    store.reset(1);
    // emits state
    player.pausePlayback();
    // emits state when backfill is finished

    playerStates = await store.done;
    expect(playerStates.map(getIsPlaying)).toEqual([false]);
    store.reset(2);

    resolveBackfill();

    playerStates = await store.done;
    expect(playerStates.map(getIsPlaying)).toEqual([false, false]);

    player.close();

    await player.isClosed;
  });

  it("provides error message for inconsistent topic datatypes", async () => {
    class DuplicateTopicsSource implements IDeserializedIterableSource {
      public readonly sourceType = "deserialized";
      public async initialize(): Promise<Initialization> {
        return {
          start: { sec: 0, nsec: 0 },
          end: { sec: 1, nsec: 0 },
          topics: [
            { name: "A", schemaName: "B" },
            { name: "A", schemaName: "C" },
          ],
          topicStats: new Map(),
          profile: undefined,
          alerts: [],
          datatypes: new Map([
            ["B", { name: "B", definitions: [] }],
            ["C", { name: "C", definitions: [] }],
          ]),
          publishersByTopic: new Map(),
        };
      }

      public async *messageIterator() {}

      public async getBackfillMessages() {
        return [];
      }
    }

    const source = new DuplicateTopicsSource();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });
    const store = new PlayerStateStore(4);
    player.setListener(async (state) => {
      await store.add(state);
    });
    const playerStates = await store.done;
    expect(playerStates.at(-1)!.alerts).toEqual([
      {
        message: "Inconsistent datatype for topic: A",
        severity: "warn",
        tip: "Topic A has messages with multiple datatypes: B, C. This may result in errors during visualization.",
      },
    ]);
    (console.warn as Mock).mockClear();
  });

  it("supports seek request during initialization", async () => {
    const source = new TestSource();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });
    const store = new PlayerStateStore(4);
    player.setSubscriptions([{ topic: defaultTopic }]);
    player.setListener(async (state) => {
      await store.add(state);
    });

    // starts a seek backfill
    player.seekPlayback(fromSec(0.5));

    const baseState: PlayerStateWithoutPlayerId = {
      activeData: {
        currentTime: fromSec(0.5),
        startTime: { sec: 0, nsec: 0 },
        endTime: { sec: 1, nsec: 0 },
        datatypes: new Map(),
        isPlaying: false,
        lastSeekTime: 0,
        messages: [],
        totalBytesReceived: 0,
        speed: 1.0,
        topics: [],
        topicStats: new Map(),
        publishedTopics: new Map<string, Set<string>>(),
      },
      alerts: [],
      capabilities: [PLAYER_CAPABILITIES.setSpeed, PLAYER_CAPABILITIES.playbackControl],
      profile: undefined,
      presence: PlayerPresence.PRESENT,
      progress: {
        fullyLoadedFractionRanges: [{ start: 0.500_000_001, end: 1 }],
        messageCache: undefined,
      },
      urlState: {
        sourceId: "test",
        parameters: undefined,
      },
      name: undefined,
    };

    const playerStates = await store.done;
    expect(playerStates).toEqual([
      {
        ...baseState,
        activeData: undefined,
        presence: PlayerPresence.INITIALIZING,
        progress: {},
      },
      { ...baseState, progress: {} },
      { ...baseState, progress: {} },
      baseState,
    ]);

    player.close();
    await player.isClosed;
  });

  it("should start a new iterator mid-tick when old iterator finishes", async () => {
    const source = new TestSource();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });
    const store = new PlayerStateStore(4);
    player.setListener(async (state) => {
      await store.add(state);
    });

    await store.done;

    // Replace the message iterator to produce 1 message (for the first tick), and then
    // set back to not producing any messages. Playback should handle this properly rather
    // than entering an infinite loop within a tick.
    const origMsgIterator = source.messageIterator.bind(source);
    source.messageIterator = async function* messageIterator(
      _args: MessageIteratorArgs,
    ): AsyncIterableIterator<Readonly<IteratorResult>> {
      source.messageIterator = origMsgIterator;

      yield {
        type: "message-event",
        msgEvent: messageEvent({
          receiveTime: { sec: 0, nsec: 99000001 },
        }),
      };
    };

    // We only wait for 1 player state to test that tick did not enter an infinite loop
    store.reset(1);
    player.startPlayback();

    {
      const playerStates = await store.done;
      expect(playerStates).toHaveLength(1);
    }

    player.close();
    await player.isClosed;
  });

  describe("pausing while the playback iterator is reading", () => {
    // The first read waits at the gate after 1050 ms: past the buffer's 1 s minimum read-ahead,
    // so playback gets that far first
    const TIMES_MS = [50, 200, 1050, 1300, 1400];
    function gatedSource(topic: string) {
      const source = new TestSource();
      const initialize = source.initialize.bind(source);
      source.initialize = async () => ({ ...(await initialize()), end: { sec: 2, nsec: 0 } });
      const gate = Promise.withResolvers<void>();
      const atGate = Promise.withResolvers<void>();
      let first = true;
      source.messageIterator = async function* (args: MessageIteratorArgs) {
        const gated = first;
        first = false;
        for (const ms of TIMES_MS) {
          const receiveTime = fromSec(ms / 1000);
          if (args.start && compare(receiveTime, args.start) < 0) {
            continue;
          }
          if (gated && ms === 1300) {
            atGate.resolve();
            await gate.promise;
          }
          yield { type: "message-event", msgEvent: messageEvent({ topic, receiveTime }) };
        }
      };
      return { source, openGate: gate.resolve, atGate: atGate.promise };
    }

    async function startPlayingToGate(topic: string, setup?: (source: TestSource) => void) {
      const { source, openGate, atGate } = gatedSource(topic);
      setup?.(source);
      const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
      player.setSubscriptions([{ topic }]);
      const states: PlayerState[] = [];
      player.setListener(async (state) => {
        states.push(state);
      });
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.currentTime).toBeDefined();
      });
      player.startPlayback();
      await atGate;
      // Let playback reach the last message before the gate, so the tick waits on the gate
      await vi.waitFor(
        () => {
          expect(toSec(states.at(-1)!.activeData!.currentTime)).toBeGreaterThan(1.03);
        },
        { timeout: 5000 },
      );
      await delay(50);
      return { player, states, openGate };
    }

    it("keeps the messages a paused tick read", async () => {
      const topic = BasicBuilder.string();
      const { player, states, openGate } = await startPlayingToGate(topic);

      player.pausePlayback();
      // The pause lands while the read still waits (e.g. on a remote file)
      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.isPlaying).toBe(false);
      });
      expect(states.at(-1)?.presence).toBe(PlayerPresence.PRESENT);
      openGate();
      await delay(50);
      player.startPlayback();
      await vi.waitFor(
        () => {
          expect(states.at(-1)?.activeData?.currentTime).toEqual({ sec: 2, nsec: 0 });
        },
        { timeout: 5000 },
      );

      const emitted = states.flatMap(
        (state) =>
          state.activeData?.messages.map((msg) => Math.round(toSec(msg.receiveTime) * 1000)) ?? [],
      );
      expect(_.uniq(emitted)).toEqual(TIMES_MS);
      player.close();
      await player.isClosed;
    });

    it("emits a message read ahead by a tick only once when the iterator is reset", async () => {
      const topic = BasicBuilder.string();
      const update = Promise.withResolvers<Initialization | undefined>();
      const { player, states, openGate } = await startPlayingToGate(topic, (source) => {
        const updates = [update.promise];
        source.waitForUpdate = async () => await (updates.shift() ?? new Promise(() => {}));
      });

      // The source grows while the tick waits: the player resets the playback iterator
      const initial = await new TestSource().initialize();
      update.resolve({ ...initial, end: { sec: 2, nsec: 0 }, updatedRanges: [] });
      await delay(10);
      openGate();
      await vi.waitFor(
        () => {
          expect(states.at(-1)?.activeData?.currentTime).toEqual({ sec: 2, nsec: 0 });
        },
        { timeout: 5000 },
      );

      // Each message reaches the panels once, in a single tick
      const emitted = _.uniqBy(
        states.filter((state) => (state.activeData?.messages.length ?? 0) > 0),
        (state) => state.activeData?.messages,
      ).flatMap(
        (state) =>
          state.activeData?.messages.map((msg) => Math.round(toSec(msg.receiveTime) * 1000)) ?? [],
      );
      expect(emitted).toEqual(TIMES_MS);
      player.close();
      await player.isClosed;
    });

    it("keeps a pending seek when paused", async () => {
      const topic = BasicBuilder.string();
      const { player, states, openGate } = await startPlayingToGate(topic);

      player.seekPlayback({ sec: 0, nsec: 500e6 });
      player.pausePlayback();
      openGate();

      await vi.waitFor(() => {
        expect(states.at(-1)?.activeData?.currentTime).toEqual({ sec: 0, nsec: 500e6 });
      });
      expect(states.at(-1)?.activeData?.isPlaying).toBe(false);
      player.close();
      await player.isClosed;
    });
  });

  it("should not override seek-backfill state when setPlayback speed is called", async () => {
    const source = new TestSource();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });
    const store = new PlayerStateStore(4);
    player.setListener(async (state) => {
      await store.add(state);
    });
    await store.done;

    player.seekPlayback({ sec: 0, nsec: 0 });
    player.setPlaybackSpeed(1);

    // // Replace the message iterator to produce 1 message (for the first tick), and then
    // // set back to not producing any messages
    const origMsgIterator = source.messageIterator.bind(source);
    source.messageIterator = async function* messageIterator(
      _args: MessageIteratorArgs,
    ): AsyncIterableIterator<Readonly<IteratorResult>> {
      source.messageIterator = origMsgIterator;

      yield {
        type: "message-event",
        msgEvent: messageEvent({
          receiveTime: { sec: 0, nsec: 99000001 },
        }),
      };
    };

    store.reset(1);

    {
      // if the playback iterator is undefined it will throw an invariant error
      expect(() => {
        player.startPlayback();
      }).not.toThrow();
      await store.done;
    }

    player.close();
    await player.isClosed;
  });

  it("should make a new message iterator when topic subscriptions change", async () => {
    const source = new TestSource();
    const topic = BasicBuilder.string();
    const secondTopic = BasicBuilder.string();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });

    const messageIteratorSpy = vi.spyOn(source, "messageIterator");

    const store = new PlayerStateStore(4);
    player.setSubscriptions([{ topic }]);
    player.setListener(async (state) => {
      await store.add(state);
    });

    // Wait for initial setup
    await store.done;

    // Call set subscriptions and add a new topic
    store.reset(2);
    player.setSubscriptions([{ topic }, { topic: secondTopic }]);

    await store.done;

    expect(messageIteratorSpy.mock.calls).toEqual([
      [
        {
          start: { sec: 0, nsec: 0 },
          end: { sec: 1, nsec: 0 },
          topics: mockTopicSelection(topic),
          abort: expect.any(AbortSignal),
          consumptionType: "partial",
        },
      ],
      [
        {
          start: { sec: 0, nsec: 99000001 },
          end: { sec: 1, nsec: 0 },
          // The first topic is cached already: only the new one is read
          topics: mockTopicSelection(secondTopic),
          abort: expect.any(AbortSignal),
          consumptionType: "partial",
        },
      ],
    ]);

    player.close();
    await player.isClosed;
  });

  it("shows the last message of a topic that is added as playback reaches the end", async () => {
    const source = new TestSource();
    const topic = BasicBuilder.string();
    const addedTopic = `${topic}-added`;
    const last = messageEvent({ topic: addedTopic, receiveTime: { sec: 0, nsec: 5e8 } });
    source.getBackfillMessages = async ({ topics }) => (topics.has(addedTopic) ? [last] : []);
    const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
    player.setSubscriptions([{ topic }]);
    const states: PlayerState[] = [];
    let isAdded = false;
    player.setListener(async (state) => {
      states.push(state);
      const { activeData } = state;
      if (!isAdded && activeData?.isPlaying === true && toSec(activeData.currentTime) === 1) {
        isAdded = true;
        player.setSubscriptions([{ topic }, { topic: addedTopic }]);
      }
    });
    await vi.waitFor(() => {
      expect(states.at(-1)?.activeData?.currentTime).toBeDefined();
    });

    player.startPlayback();

    await vi.waitFor(
      () => {
        expect(isAdded).toBe(true);
        expect(states.at(-1)?.activeData?.isPlaying).toBe(false);
      },
      { timeout: 5000 },
    );
    await delay(50);
    expect(states.flatMap((state) => state.activeData?.messages ?? [])).toEqual([last]);
    expect(states.at(-1)?.activeData?.isPlaying).toBe(false);
    player.close();
    await player.isClosed;
  });

  it("keeps playing when the source grows while a topic added at the end is loading", async () => {
    // Given a player at the end that loads the last message of an added topic
    const source = new TestSource();
    const initial = await source.initialize();
    const grow = Promise.withResolvers<Initialization | undefined>();
    const updates = [grow.promise];
    source.waitForUpdate = async () => await updates.shift();
    const loading = Promise.withResolvers<void>();
    const loaded = Promise.withResolvers<void>();
    source.getBackfillMessages = async () => {
      loading.resolve();
      await loaded.promise;
      return [];
    };
    const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
    player.setSubscriptions([{ topic: "/first" }]);
    const states: PlayerState[] = [];
    player.setListener(async (state) => {
      states.push(state);
      const { activeData } = state;
      if (activeData?.isPlaying === true && toSec(activeData.currentTime) === 1) {
        player.setSubscriptions([{ topic: "/first" }, { topic: "/added" }]);
      }
    });
    await vi.waitFor(() => {
      expect(states.at(-1)?.activeData?.currentTime).toBeDefined();
    });
    player.startPlayback();
    await loading.promise;

    // When the source grows meanwhile
    grow.resolve({ ...initial, end: { sec: 5, nsec: 0 }, updatedRanges: [] });
    await vi.waitFor(() => {
      expect(states.at(-1)?.activeData?.endTime).toEqual({ sec: 5, nsec: 0 });
    });
    loaded.resolve();

    // Then playback goes on into the new data
    await vi.waitFor(() => {
      expect(toSec(states.at(-1)!.activeData!.currentTime)).toBeGreaterThan(1);
    });
    player.close();
    await player.isClosed;
  });

  it("stamps frames with the generation of the subscriptions they were loaded for", async () => {
    const source = new TestSource();
    const topic = BasicBuilder.string();
    const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
    const store = new PlayerStateStore(4);
    player.setSubscriptions([{ topic }], 1);
    player.setListener(async (state) => {
      await store.add(state);
    });
    expect((await store.done).at(-1)?.activeData?.subscriptionGeneration).toBe(1);

    // The same selection again needs no new load; a new one loads for its generation
    store.reset(2);
    player.setSubscriptions([{ topic }], 2);
    player.setSubscriptions([{ topic }, { topic: BasicBuilder.string() }], 3);
    expect((await store.done).at(-1)?.activeData?.subscriptionGeneration).toBe(3);

    player.close();
    await player.isClosed;
  });

  describe("showing the last messages that playback leaves out", () => {
    /** A player of a 10 s recording with "/a" every 10 ms and "/once" only at 0.2 s */
    async function setup() {
      const times: [string, number][] = _.range(0, 1000).map((i) => ["/a", i * 10]);
      times.splice(21, 0, ["/once", 200]);
      const events = times.map(([topic, ms]) =>
        messageEvent({ topic, receiveTime: fromMillis(ms) }),
      );
      const source = new TestSource();
      const initial = await source.initialize();
      source.initialize = async () => ({ ...initial, end: { sec: 10, nsec: 0 } });
      source.messageIterator = async function* ({ topics, start, end }) {
        for (const msgEvent of events) {
          if (
            topics.has(msgEvent.topic) &&
            (!start || compare(msgEvent.receiveTime, start) >= 0) &&
            (!end || compare(msgEvent.receiveTime, end) <= 0)
          ) {
            yield { type: "message-event", msgEvent };
          }
        }
      };
      source.getBackfillMessages = async ({ topics, time, abortSignal }) => {
        await Promise.race([
          delay(slow.readMs),
          new Promise((resolve) => abortSignal?.addEventListener("abort", resolve)),
        ]);
        abortSignal?.throwIfAborted();
        return [...topics.keys()].flatMap(
          (topic) =>
            events.findLast(
              (event) => event.topic === topic && compare(event.receiveTime, time) <= 0,
            ) ?? [],
        );
      };
      const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
      const frames: NonNullable<PlayerState["activeData"]>[] = [];
      // How long a frame takes to render, and a backfill to read
      const slow = { frameMs: 0, readMs: 0 };
      player.setSubscriptions([{ topic: "/a" }], 1);
      player.setListener(async ({ activeData }) => {
        if (activeData) {
          frames.push(activeData);
        }
        if (slow.frameMs > 0) {
          await delay(slow.frameMs);
        }
      });
      player.seekPlayback({ sec: 1, nsec: 0 });
      await vi.waitFor(() => {
        expect(frames.flatMap(({ messages }) => messages)).toHaveLength(1);
      });
      await delay(0);
      frames.length = 0;
      const shown = (topic: string) =>
        frames.flatMap(({ messages }) => messages.filter((event) => event.topic === topic));
      return { player, frames, shown, slow, source };
    }

    it("shows the last message of a topic added during playback, once and without a seek", async () => {
      const { player, frames, shown } = await setup();
      player.startPlayback();
      await vi.waitFor(() => {
        expect(shown("/a").length).toBeGreaterThan(2);
      });
      const { lastSeekTime } = frames.at(-1)!;

      player.setSubscriptions([{ topic: "/a" }, { topic: "/once" }], 2);

      await vi.waitFor(() => {
        expect(shown("/once")).toHaveLength(1);
      });
      const count = shown("/a").length;
      await vi.waitFor(() => {
        expect(shown("/a").length).toBeGreaterThan(count + 2);
      });
      expect(frames.some(({ hasSkippedMessages }) => hasSkippedMessages === true)).toBe(false);
      expect(shown("/once")).toHaveLength(1);
      expect(frames.at(-1)).toMatchObject({ isPlaying: true, lastSeekTime });
      // Every message of the other topic, once
      expect(shown("/a").map(({ receiveTime }) => Math.round(toSec(receiveTime) * 100))).toEqual(
        shown("/a").map((_event, i) => 101 + i),
      );
      player.close();
      await player.isClosed;
    });

    it("loads a topic added just before a pause", async () => {
      const { player, frames, shown } = await setup();
      player.startPlayback();

      player.setSubscriptions([{ topic: "/a" }, { topic: "/once" }], 2);
      player.pausePlayback();

      await vi.waitFor(() => {
        expect(shown("/once")).toHaveLength(1);
      });
      expect(frames.at(-1)?.isPlaying).toBe(false);

      // And playback starts again
      await delay(10);
      player.startPlayback();
      await vi.waitFor(() => {
        expect(shown("/a").length).toBeGreaterThan(2);
      });
      player.close();
      await player.isClosed;
    });

    it("shows the last message at the playhead when paused at a speed that leaves out messages", async () => {
      const { player, frames, shown } = await setup();
      player.setPlaybackSpeed(10);
      player.startPlayback();
      await vi.waitFor(() => {
        expect(shown("/a").length).toBeGreaterThan(20);
      });

      player.pausePlayback();
      await delay(50);

      expect(frames.some(({ hasSkippedMessages }) => hasSkippedMessages === true)).toBe(true);
      const { currentTime, isPlaying } = frames.at(-1)!;
      expect(isPlaying).toBe(false);
      const latest = shown("/a").at(-1)!.receiveTime;
      expect(toSec(currentTime) - toSec(latest)).toBeLessThan(0.01);
      expect(compare(latest, currentTime)).toBeLessThanOrEqual(0);
      const shownTimes = shown("/a").map(({ receiveTime }) => toSec(receiveTime));
      expect(shownTimes).toEqual(_.uniq(shownTimes));
      player.close();
      await player.isClosed;
    });

    it("keeps a seek that a pause at such a speed follows at once", async () => {
      const { player, frames, shown, slow } = await setup();
      slow.frameMs = 30;
      player.setPlaybackSpeed(10);
      player.startPlayback();
      await vi.waitFor(() => {
        expect(shown("/a").length).toBeGreaterThan(20);
      });

      player.seekPlayback({ sec: 9, nsec: 0 });
      player.pausePlayback();
      await delay(150);

      expect(frames.at(-1)).toMatchObject({ isPlaying: false, currentTime: { sec: 9, nsec: 0 } });
      player.close();
      await player.isClosed;
    });

    it("shows the pause before the messages it loads", async () => {
      const { player, frames, shown, slow } = await setup();
      player.setPlaybackSpeed(10);
      player.startPlayback();
      await vi.waitFor(() => {
        expect(shown("/a").length).toBeGreaterThan(20);
      });
      slow.readMs = 300;
      // Between two frames, so that none is on its way that would show the pause anyway
      const count = frames.length;
      while (frames.length === count) {
        await delay(0);
      }

      player.setSubscriptions([{ topic: "/a" }, { topic: "/once" }], 2);
      player.pausePlayback();
      await delay(100);

      expect(frames.at(-1)?.isPlaying).toBe(false);
      expect(shown("/once")).toHaveLength(0);
      player.close();
      await player.isClosed;
    });

    it("plays on right after a pause, without waiting for what the pause loads", async () => {
      const { player, frames, shown, slow, source } = await setup();
      player.setPlaybackSpeed(10);
      player.startPlayback();
      await vi.waitFor(() => {
        expect(shown("/a").length).toBeGreaterThan(20);
      });
      const backfill = vi.spyOn(source, "getBackfillMessages");
      // A topic whose last message no cache has
      player.setSubscriptions([{ topic: "/a" }, { topic: "/once" }], 2);
      await vi.waitFor(() => {
        expect(shown("/once")).toHaveLength(1);
      });
      backfill.mockClear();
      slow.readMs = 1000;

      player.pausePlayback();
      await vi.waitFor(() => {
        expect(backfill).toHaveBeenCalled();
      });
      player.startPlayback();
      frames.length = 0;
      await delay(200);

      expect(shown("/a").length).toBeGreaterThan(2);
      player.close();
      await player.isClosed;
    });

    it("plays on when a pause is taken back while a frame still renders", async () => {
      const { player, frames, shown, slow } = await setup();
      slow.frameMs = 30;
      player.startPlayback();
      await vi.waitFor(() => {
        expect(shown("/a").length).toBeGreaterThan(2);
      });

      player.pausePlayback();
      player.startPlayback();
      frames.length = 0;
      await delay(200);

      expect(frames.at(-1)?.isPlaying).toBe(true);
      expect(shown("/a").length).toBeGreaterThan(2);
      player.close();
      await player.isClosed;
    });

    it("loads the skipped messages when paused while an added topic loads, each once", async () => {
      const { player, frames, shown, slow } = await setup();
      player.setPlaybackSpeed(10);
      player.startPlayback();
      await vi.waitFor(() => {
        expect(shown("/a").length).toBeGreaterThan(20);
      });
      slow.readMs = 60;

      player.setSubscriptions([{ topic: "/a" }, { topic: "/once" }], 2);
      await delay(40);
      player.pausePlayback();
      await delay(250);

      const { currentTime, isPlaying } = frames.at(-1)!;
      expect(isPlaying).toBe(false);
      const latest = shown("/a").at(-1)!.receiveTime;
      expect(toSec(currentTime) - toSec(latest)).toBeLessThan(0.01);
      expect(shown("/once")).toHaveLength(1);
      player.close();
      await player.isClosed;
    });

    it("doesn't go back to a step's time that is before a pending seek", async () => {
      const { player, frames } = await setup();

      player.seekPlayback({ sec: 5, nsec: 0 });
      player.playUntil({ sec: 2, nsec: 0 });
      await delay(50);

      expect(frames.at(-1)).toMatchObject({ isPlaying: false, currentTime: { sec: 5, nsec: 0 } });
      player.close();
      await player.isClosed;
    });
  });

  describe("loading only missing topics while paused", () => {
    const playhead = { sec: 0, nsec: 5e8 };

    /** A player paused at `playhead` that shows "/a"; later reads take `readMs` */
    async function setup(readMs = 0, messageIterator?: TestSource["messageIterator"]) {
      const source = new TestSource();
      if (messageIterator) {
        source.messageIterator = messageIterator;
      }
      const reads: { topics: string[]; time: Time }[] = [];
      let isSetUp = false;
      const updated = Promise.withResolvers<Initialization | undefined>();
      const updates = [updated.promise];
      source.waitForUpdate = async () => await updates.shift();
      vi.spyOn(source, "getBackfillMessages").mockImplementation(async ({ topics, time }) => {
        reads.push({ topics: [...topics.keys()].toSorted(), time });
        if (isSetUp) {
          await delay(readMs);
        }
        return [...topics.keys()].map((topic) =>
          messageEvent({ topic, receiveTime: { sec: 0, nsec: 1 } }),
        );
      });
      const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
      const frames: NonNullable<PlayerState["activeData"]>[] = [];
      const render = { ms: 0 };
      player.setSubscriptions([{ topic: "/a" }], 1);
      player.seekPlayback(playhead);
      player.setListener(async ({ activeData }) => {
        if (activeData) {
          frames.push(activeData);
        }
        if (render.ms > 0) {
          await delay(render.ms);
        }
      });
      const shown = () => frames.flatMap(({ messages }) => messages.map(({ topic }) => topic));
      await vi.waitFor(() => {
        expect(shown()).toEqual(["/a"]);
      });
      await delay(0);
      expect(reads).toEqual([{ topics: ["/a"], time: playhead }]);
      isSetUp = true;
      reads.length = 0;
      frames.length = 0;
      // A real seek would now get another time
      mockDateNow.mockReturnValue(1000);
      const initial = await source.initialize();
      const update = () => {
        updated.resolve(initial);
      };
      return { player, source, reads, frames, render, shown, update };
    }

    it("reads only an added topic and leaves what is shown", async () => {
      const { player, reads, frames, shown } = await setup();

      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }], 2, { load: "missing" });
      await vi.waitFor(() => {
        expect(shown()).toEqual(["/b"]);
      });

      expect(reads).toEqual([{ topics: ["/b"], time: playhead }]);
      expect(frames.map(({ lastSeekTime }) => lastSeekTime)).toEqual(frames.map(() => 0));
      expect(frames.at(-1)?.subscriptionGeneration).toBe(2);
      player.close();
      await player.isClosed;
    });

    it("reads nothing for a removed topic", async () => {
      const { player, reads, frames, shown } = await setup();

      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }], 2, { load: "missing" });
      await vi.waitFor(() => {
        expect(shown()).toEqual(["/b"]);
      });
      player.setSubscriptions([{ topic: "/a" }], 3, { load: "missing" });
      await vi.waitFor(() => {
        expect(frames.at(-1)?.subscriptionGeneration).toBe(3);
      });

      expect(reads.map(({ topics }) => topics)).toEqual([["/b"]]);
      expect(shown()).toEqual(["/b"]);
      expect(frames.at(-1)?.lastSeekTime).toBe(0);
      player.close();
      await player.isClosed;
    });

    it("still loads a topic when another one follows before it is read", async () => {
      const { player, reads, frames, shown } = await setup(20);

      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }], 2, { load: "missing" });
      await delay(0);
      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }, { topic: "/c" }], 3, {
        load: "missing",
      });
      await vi.waitFor(() => {
        expect(shown()).toEqual(["/b", "/c"]);
      });

      expect(reads.map(({ topics }) => topics)).toEqual([["/b"], ["/b", "/c"]]);
      expect(frames.at(-1)?.lastSeekTime).toBe(0);
      player.close();
      await player.isClosed;
    });

    it("loads every topic for a seek that comes while an added one loads", async () => {
      const { player, frames, reads, shown } = await setup(20);

      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }], 2, { load: "missing" });
      await delay(0);
      player.seekPlayback({ sec: 0, nsec: 7e8 });
      await vi.waitFor(() => {
        expect(shown().toSorted()).toEqual(["/a", "/b"]);
      });

      expect(reads.at(-1)).toEqual({ topics: ["/a", "/b"], time: { sec: 0, nsec: 7e8 } });
      expect(frames.at(-1)?.lastSeekTime).toBe(1000);
      player.close();
      await player.isClosed;
    });

    it("loads every topic when its messages move while an added one loads", async () => {
      const { player, frames, shown, update } = await setup(20);

      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }], 2, { load: "missing" });
      await delay(0);
      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }, { topic: "/c" }], 3, {
        load: "missing",
      });
      update();
      await vi.waitFor(() => {
        expect(shown().toSorted()).toEqual(["/a", "/b", "/c"]);
      });

      expect(frames.at(-1)?.lastSeekTime).toBe(1000);
      player.close();
      await player.isClosed;
    });

    it("loads only what is missing after a topic was added during playback", async () => {
      const { player, reads, frames, shown } = await setup();

      player.startPlayback();
      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }], 2, { load: "missing" });
      player.pausePlayback();
      await vi.waitFor(() => {
        expect(frames.at(-1)?.isPlaying).toBe(false);
      });
      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }, { topic: "/c" }], 3, {
        load: "missing",
      });
      await vi.waitFor(() => {
        expect(shown().toSorted()).toEqual(["/b", "/c"]);
      });

      expect(reads.flatMap(({ topics }) => topics).toSorted()).toEqual(["/b", "/c"]);
      expect(frames.at(-1)?.lastSeekTime).toBe(0);
      player.close();
      await player.isClosed;
    });

    it("sends a topic again when asked to, without reading it again", async () => {
      const { player, reads, frames, shown } = await setup();

      player.setSubscriptions([{ topic: "/a" }], 2, { load: "missing", resend: ["/a"] });
      await vi.waitFor(() => {
        expect(shown()).toEqual(["/a"]);
      });

      expect(reads.filter(({ topics }) => topics.length > 0)).toEqual([]);
      expect(frames.at(-1)?.lastSeekTime).toBe(0);
      player.close();
      await player.isClosed;
    });

    it("reads a topic once when a quick look comes back to it, until the time changes", async () => {
      const { player, reads, shown, frames } = await setup();
      const look = async (generation: number, ...topics: string[]) => {
        frames.length = 0;
        player.setSubscriptions(
          [{ topic: "/a" }, ...topics.map((topic) => ({ topic }))],
          generation,
          {
            load: "missing",
          },
        );
        await vi.waitFor(() => {
          expect(frames.at(-1)?.subscriptionGeneration).toBe(generation);
        });
        expect(shown()).toEqual(topics);
      };

      await look(2, "/b");
      await look(3, "/c");
      await look(4, "/b");
      expect(reads.flatMap(({ topics }) => topics)).toEqual(["/b", "/c"]);

      await look(5);
      player.seekPlayback({ sec: 0, nsec: 7e8 });
      await vi.waitFor(() => {
        expect(shown()).toEqual(["/a"]);
      });
      await delay(0);
      await look(6, "/b");
      expect(reads.at(-1)).toEqual({ topics: ["/b"], time: { sec: 0, nsec: 7e8 } });
      player.close();
      await player.isClosed;
    });

    it("reads ahead for an added topic only once playback goes on", async () => {
      const { player, source, frames } = await setup();
      const messageIterator = vi.spyOn(source, "messageIterator");
      const readAhead = () => messageIterator.mock.calls.map(([args]) => [...args.topics.keys()]);

      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }], 2, { load: "missing" });
      await vi.waitFor(() => {
        expect(frames.at(-1)?.subscriptionGeneration).toBe(2);
      });
      await delay(10);
      expect(readAhead()).toEqual([]);

      player.startPlayback();
      await vi.waitFor(() => {
        expect(readAhead()).toContainEqual(expect.arrayContaining(["/b"]));
      });
      await vi.waitFor(() => {
        expect(frames.at(-1)!.currentTime).not.toEqual(playhead);
      });
      player.close();
      await player.isClosed;
    });

    it("loads an added topic where a tick ended that was still running at the pause", async () => {
      const { player, reads, frames, render } = await setup(0, async function* ({ start, topics }) {
        for (let ms = 510; ms < 1000; ms += 10) {
          const receiveTime = { sec: 0, nsec: ms * 1e6 };
          if (topics.has("/a") && compare(receiveTime, start!) >= 0) {
            yield { type: "message-event", msgEvent: messageEvent({ topic: "/a", receiveTime }) };
          }
        }
      });
      render.ms = 50;
      mockDateNow.mockImplementation(() => performance.now());
      const shownA = () =>
        frames.flatMap(({ messages }) => messages.filter(({ topic }) => topic === "/a"));
      player.startPlayback();
      await vi.waitFor(() => {
        expect(shownA().length).toBeGreaterThan(2);
      });

      // When a topic is added right after a pause, while a tick waits for the last frame
      await delay(20);
      player.pausePlayback();
      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }], 2, { load: "missing" });
      await vi.waitFor(() => {
        expect(frames.flatMap(({ messages }) => messages).at(-1)?.topic).toBe("/b");
      });

      // Then the playhead isn't before what is shown
      const { currentTime } = frames.at(-1)!;
      expect(compare(currentTime, shownA().at(-1)!.receiveTime)).toBeGreaterThanOrEqual(0);
      expect(reads.at(-1)).toEqual({ topics: ["/b"], time: currentTime });
      player.close();
      await player.isClosed;
    });

    it("loads a topic that is added just as playback goes on after a quick look", async () => {
      const { player, shown } = await setup();
      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }], 2, { load: "missing" });
      await vi.waitFor(() => {
        expect(shown()).toEqual(["/b"]);
      });
      await delay(0);

      player.startPlayback();
      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }, { topic: "/c" }], 3);

      await vi.waitFor(() => {
        expect(shown()).toContain("/c");
      });
      player.close();
      await player.isClosed;
    });

    it("loads only the missing topic after playback was paused", async () => {
      const { player, reads, frames, shown } = await setup();
      player.playUntil({ sec: 0, nsec: 6e8 });
      await vi.waitFor(() => {
        expect(frames.at(-1)).toMatchObject({
          isPlaying: false,
          currentTime: { sec: 0, nsec: 6e8 },
        });
      });

      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }], 2, { load: "missing" });
      await vi.waitFor(() => {
        expect(shown()).toEqual(["/b"]);
      });
      expect(reads).toEqual([{ topics: ["/b"], time: { sec: 0, nsec: 6e8 } }]);
      expect(frames.at(-1)?.lastSeekTime).toBe(0);
      player.close();
      await player.isClosed;
    });

    it("sends a topic again that was removed during a seek while playing", async () => {
      const { player, frames, shown } = await setup(20);
      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }], 2, { load: "missing" });
      await vi.waitFor(() => {
        expect(shown()).toEqual(["/b"]);
      });
      player.startPlayback();
      player.seekPlayback({ sec: 0, nsec: 7e8 });
      await delay(0);
      player.setSubscriptions([{ topic: "/a" }], 3, { load: "missing" });
      player.pausePlayback();
      await vi.waitFor(() => {
        expect(frames.at(-1)).toMatchObject({ isPlaying: false, lastSeekTime: 1000 });
      });
      frames.length = 0;

      player.setSubscriptions([{ topic: "/a" }, { topic: "/b" }], 4, { load: "missing" });
      await vi.waitFor(() => {
        expect(shown()).toEqual(["/b"]);
      });
      player.close();
      await player.isClosed;
    });

    it("loads a shown topic again only when it needs more fields", async () => {
      const { player, frames, shown } = await setup();

      // It was sent whole
      player.setSubscriptions(
        [
          { topic: "/a", fields: ["x"] },
          { topic: "/b", fields: ["x"] },
        ],
        2,
        {
          load: "missing",
        },
      );
      await vi.waitFor(() => {
        expect(shown()).toEqual(["/b"]);
      });
      player.setSubscriptions([{ topic: "/a", fields: ["x"] }, { topic: "/b" }], 3, {
        load: "missing",
      });
      await vi.waitFor(() => {
        expect(shown()).toEqual(["/b", "/b"]);
      });

      expect(frames.at(-1)?.lastSeekTime).toBe(0);
      player.close();
      await player.isClosed;
    });
  });

  it("preloads from the playhead, not from the start", async () => {
    const source = new TestSource();
    const topic = BasicBuilder.string();
    const player = new IterablePlayer({ source, enablePreload: true, sourceId: "test" });
    const messageIteratorSpy = vi.spyOn(source, "messageIterator");

    player.setSubscriptions([{ topic, preloadType: "full" }]);
    player.seekPlayback({ sec: 0, nsec: 800e6 });
    player.setListener(async () => {});

    await vi.waitFor(() => {
      expect(messageIteratorSpy.mock.calls.some(([args]) => args.consumptionType === "full")).toBe(
        true,
      );
    });
    const firstPreload = messageIteratorSpy.mock.calls.find(
      ([args]) => args.consumptionType === "full",
    );
    expect(firstPreload?.[0].start).toEqual({ sec: 0, nsec: 800e6 });

    player.close();
    await player.isClosed;
  });

  it("strips unauthorized sampling requests from direct subscriptions", async () => {
    const source = new TestSource();
    const topic = BasicBuilder.string();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });

    const messageIteratorSpy = vi.spyOn(source, "messageIterator");
    player.setSubscriptions([
      {
        topic,
        samplingRequest: { mode: "latest-per-render-tick" },
      },
    ]);

    const store = new PlayerStateStore(4);
    player.setListener(async (state) => {
      await store.add(state);
    });
    await store.done;

    expect(messageIteratorSpy).toHaveBeenCalledTimes(1);
    const messageIteratorArgs = messageIteratorSpy.mock.calls[0]?.[0];
    expect(messageIteratorArgs?.topics.get(topic)).toEqual({ topic });

    player.close();
    await player.isClosed;
  });

  it("keeps authorized sampling requests from trusted subscriptions", async () => {
    const source = new TestSource();
    const topic = BasicBuilder.string();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });

    const messageIteratorSpy = vi.spyOn(source, "messageIterator");
    player.setSubscriptions([
      {
        topic,
        samplingRequest: { mode: "latest-per-render-tick" },
        samplingAuthorized: true,
      } as InternalSubscribePayload,
    ]);

    const store = new PlayerStateStore(4);
    player.setListener(async (state) => {
      await store.add(state);
    });
    await store.done;

    expect(messageIteratorSpy).toHaveBeenCalledTimes(1);
    const messageIteratorArgs = messageIteratorSpy.mock.calls[0]?.[0];
    expect(messageIteratorArgs?.topics.get(topic)).toEqual({
      topic,
      samplingRequest: { mode: "latest-per-render-tick" },
      samplingAuthorized: true,
    });

    player.close();
    await player.isClosed;
  });

  it("skims at high speed, takes larger steps while the source can't keep up and smaller ones once it does, without a reset per step", async () => {
    // A source that first needs 100ms per skim update while 50x at 30 updates/s needs one every
    // 33ms, then keeps up again
    let slow = true;
    class SlowSource extends TestSource {
      public override async initialize(): Promise<Initialization> {
        return { ...(await super.initialize()), end: { sec: 10_000, nsec: 0 } };
      }

      public override async *messageIterator(
        args: MessageIteratorArgs,
      ): AsyncIterableIterator<Readonly<IteratorResult>> {
        const startSec = (args.start?.sec ?? 0) + (args.start?.nsec ?? 0) / 1e9;
        const stepSec = args.skimInterval
          ? args.skimInterval.sec + args.skimInterval.nsec / 1e9
          : 1;
        for (let t = startSec + stepSec; t < 10_000; t += stepSec) {
          const delayMs = slow ? 100 : 1;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          yield { type: "stamp", stamp: fromSec(t) };
        }
      }
    }
    // Keeping up is measured against the wall clock
    mockDateNow.mockRestore();
    const source = new SlowSource();
    const iteratorSpy = vi.spyOn(source, "messageIterator");
    const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
    player.setSubscriptions([{ topic: defaultTopic }]);
    const present = Promise.withResolvers<void>();
    let currentTime: Time | undefined;
    player.setListener(async (state) => {
      currentTime = state.activeData?.currentTime ?? currentTime;
      if (state.presence === PlayerPresence.PRESENT) {
        present.resolve();
      }
    });
    player.setPlaybackSpeed(50);
    await present.promise;
    player.startPlayback();

    await new Promise((resolve) => setTimeout(resolve, 4500));
    const skimSec = () =>
      iteratorSpy.mock.calls.map(([args]) =>
        args.skimInterval ? args.skimInterval.sec + args.skimInterval.nsec / 1e9 : undefined,
      );
    // Starts at 30 updates per second ...
    expect(skimSec()[0]).toBeCloseTo(50 / 30);
    // ... and drops to roughly the 10 per second the source delivers
    const dropped = skimSec().at(-1)!;
    expect(dropped).toBeGreaterThanOrEqual(50 / 15);
    expect(dropped).toBeLessThanOrEqual(50 / 5);

    // Once the source keeps up again, it takes more updates again, but a step up waits for three
    // checks in a row (9s) before it resets the iterator and drops what was read ahead ...
    slow = false;
    await new Promise((resolve) => setTimeout(resolve, 7000));
    expect(skimSec().at(-1)!).toBeGreaterThanOrEqual(dropped);
    // ... or for the next reset
    player.seekPlayback({ sec: currentTime!.sec - 1, nsec: currentTime!.nsec });
    await vi.waitFor(() => {
      expect(skimSec().at(-1)!).toBeLessThan(dropped);
    });

    player.close();
    await player.isClosed;
  }, 20_000);

  it("should allow changing subscriptions when player in start-play state", async () => {
    const source = new TestSource();
    const topic = BasicBuilder.string();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });

    const messageIteratorSpy = vi.spyOn(source, "messageIterator");

    const store = new PlayerStateStore(3);
    player.setListener(async (state) => {
      await store.add(state);
    });
    // Wait for player to be in start-play state
    await store.done;
    player.setSubscriptions([{ topic }]);

    // Wait for player's initial setup to complete (seek-backfill + idle)
    store.reset(2);
    await store.done;

    expect(messageIteratorSpy.mock.calls).toEqual([
      [
        {
          start: { sec: 0, nsec: 99000001 },
          end: { sec: 1, nsec: 0 },
          topics: mockTopicSelection(topic),
          abort: expect.any(AbortSignal),
          consumptionType: "partial",
        },
      ],
    ]);

    player.close();
    await player.isClosed;
  });

  it("should return the correct frozen metadata", async () => {
    const source = new TestSource();
    const player = new IterablePlayer({
      source,
      enablePreload: false,
      sourceId: "test",
    });

    const metadata = player.getMetadata();

    // At first, metadata is empty because it's initialized in an async way.
    expect(metadata).toHaveLength(0);

    // Setup store to player update to be in start-play state
    const store = new PlayerStateStore(4);
    player.setListener(async (state) => {
      await store.add(state);
    });
    // Wait for player to be in start-play state
    await store.done;

    const metadataInitialized = player.getMetadata();
    expect(metadataInitialized).toHaveLength(1);
    expect(() => {
      // @ts-expect-error because the array is type as readonly
      metadataInitialized.pop();
    }).toThrow();
  });

  describe("getBatchIterator", () => {
    it("inspects multiple serialized topics in one source iterator without decoding payloads", async () => {
      const baseSource = new TestSource();
      const rawIterator = vi.fn(async function* (
        args: MessageIteratorArgs,
      ): AsyncIterableIterator<IteratorResult<Uint8Array>> {
        if (args.consumptionType !== "full") {
          return;
        }
        for (const topic of args.topics.keys()) {
          yield {
            type: "message-event",
            msgEvent: {
              topic,
              schemaName: "",
              receiveTime: { sec: 0, nsec: 0 },
              message: new Uint8Array([123]),
              sizeInBytes: 999,
            },
          };
        }
      });
      const source: ISerializedIterableSource = {
        sourceType: "serialized",
        initialize: async () => await baseSource.initialize(),
        messageIterator: rawIterator,
        getBackfillMessages: async () => [],
      };
      const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
      expect(player.getInspectionIterator(["/a"])).toBeUndefined();
      const store = new PlayerStateStore(4);
      player.setListener(async (state) => {
        await store.add(state);
      });
      await store.done;
      rawIterator.mockClear();
      const iterator = player.getInspectionIterator(["/a", "/b"], { start: { sec: 0, nsec: 0 } });
      expect(iterator).toBeDefined();
      const results = [];
      for await (const item of iterator!) {
        results.push(item);
      }
      expect(rawIterator).toHaveBeenCalledTimes(1);
      expect(rawIterator).toHaveBeenCalledWith({
        topics: new Map([
          ["/a", { topic: "/a" }],
          ["/b", { topic: "/b" }],
        ]),
        start: { sec: 0, nsec: 0 },
        consumptionType: "full",
      });
      expect(results).toHaveLength(2);
      expect(results[0]).toMatchObject({
        type: "message-event",
        msgEvent: {
          topic: "/a",
          serializedSizeInBytes: 1,
          message: undefined,
        },
      });
      player.close();
    });

    it("decodes only the requested fields when inspecting", async () => {
      const encode = (text: string) => new TextEncoder().encode(text);
      const good = encode('{"header":{"frame_id":"map"},"data":5}');
      const source: ISerializedIterableSource = {
        sourceType: "serialized",
        initialize: async () => ({
          start: { sec: 0, nsec: 0 },
          end: { sec: 1, nsec: 0 },
          topics: [{ name: "/a", schemaName: undefined, messageEncoding: "json" }],
          topicStats: new Map(),
          alerts: [],
          datatypes: new Map(),
          profile: "",
          publishersByTopic: new Map(),
        }),
        async *messageIterator() {
          for (const message of [good, encode("{")]) {
            yield {
              type: "message-event",
              msgEvent: {
                topic: "/a",
                receiveTime: { sec: 0, nsec: 0 },
                message,
                sizeInBytes: message.byteLength,
                schemaName: "",
              },
            };
          }
        },
        getBackfillMessages: async () => [],
      };
      const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
      const store = new PlayerStateStore(4);
      player.setListener(async (state) => {
        await store.add(state);
      });
      await store.done;
      const events = [];
      for await (const item of player.getInspectionIterator(["/a"], { fields: ["header"] })!) {
        events.push(item);
      }
      expect(events).toMatchObject([
        {
          msgEvent: {
            message: { header: { frame_id: "map" } },
            serializedSizeInBytes: good.byteLength,
          },
        },
        // Can't be decoded: still counted, without content
        { msgEvent: { message: undefined, serializedSizeInBytes: 1 } },
      ]);
      expect(events[0]).not.toHaveProperty("msgEvent.message.data");
      player.close();
    });

    it("should return undefined when messageRangeSource is not available", () => {
      const source = new TestSource();
      const player = new IterablePlayer({
        source,
        enablePreload: false,
        sourceId: "test",
      });

      // Before initialization, messageRangeSource should be undefined
      const iterator = player.getBatchIterator("test_topic");
      expect(iterator).toBeUndefined();
    });

    it("stops range reads when the player closes", async () => {
      // Panels re-subscribe to the new data source; the old one's reads must not keep going
      const source = new TestSource();
      const signals: AbortSignal[] = [];
      source.messageIterator = async function* (args: MessageIteratorArgs) {
        if (args.consumptionType !== "full") {
          return;
        }
        signals.push(args.abort!);
        yield {
          type: "message-event",
          msgEvent: messageEvent({
            topic: "test_topic",
            receiveTime: { sec: 1, nsec: 0 },
            message: {},
            sizeInBytes: 1,
            schemaName: "",
          }),
        };
        await new Promise(() => {});
      };
      const player = new IterablePlayer({ source, enablePreload: false, sourceId: "test" });
      const store = new PlayerStateStore(4);
      player.setListener(async (state) => {
        await store.add(state);
      });
      await store.done;
      const iterator = player.getBatchIterator("test_topic")!;
      await iterator.next();
      expect(signals.map((signal) => signal.aborted)).toEqual([false]);

      player.close();

      expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    });

    it("should create correct topic selection and call messageIterator", async () => {
      const source = new TestSource();

      // Mock the messageIterator method to track calls
      const mockMessageIterator = vi.fn().mockImplementation(async function* () {
        yield {
          type: "message-event",
          msgEvent: messageEvent({
            topic: "test_topic",
            receiveTime: { sec: 1, nsec: 0 },
            message: { data: BasicBuilder.string() },
            sizeInBytes: 100,
            schemaName: "test_schema",
          }),
        };
      });

      source.messageIterator = mockMessageIterator;

      const player = new IterablePlayer({
        source,
        enablePreload: false,
        sourceId: "test",
      });

      // Wait for initialization
      const store = new PlayerStateStore(4);
      player.setListener(async (state) => {
        await store.add(state);
      });
      await store.done;

      // Now getBatchIterator should work
      const iterator = player.getBatchIterator("test_topic");
      expect(iterator).toBeDefined();

      // Consume one item from the iterator to verify it works
      expect(iterator).toBeDefined();
      const result = await iterator!.next();
      expect(result.done).toBe(false);
      // Verify we got a message event
      expect((result as any).value.type).toBe("message-event");

      // Verify that messageIterator was called with correct parameters
      expect(mockMessageIterator).toHaveBeenCalledWith({
        topics: new Map([["test_topic", { topic: "test_topic" }]]),
        consumptionType: "full",
        abort: expect.any(AbortSignal),
      });
    });

    it("should handle multiple topics correctly", async () => {
      const source = new TestSource();

      const mockMessageIterator = vi.fn().mockImplementation(async function* () {
        yield {
          type: "message-event",
          msgEvent: messageEvent({
            topic: "topic1",
            receiveTime: { sec: 1, nsec: 0 },
            message: { data: BasicBuilder.string() },
            sizeInBytes: 100,
            schemaName: "test_schema",
          }),
        };
        yield {
          type: "message-event",
          msgEvent: messageEvent({
            topic: "topic2",
            receiveTime: { sec: 2, nsec: 0 },
            message: { data: BasicBuilder.string() },
            sizeInBytes: 100,
            schemaName: "test_schema",
          }),
        };
      });

      source.messageIterator = mockMessageIterator;

      const player = new IterablePlayer({
        source,
        enablePreload: false,
        sourceId: "test",
      });

      // Wait for initialization
      const store = new PlayerStateStore(4);
      player.setListener(async (state) => {
        await store.add(state);
      });
      await store.done;

      // Range reads that start together share one read of the recording
      const iterator1 = player.getBatchIterator("topic1");
      const iterator2 = player.getBatchIterator("topic2");
      const topics = async (iterator: AsyncIterableIterator<Readonly<IteratorResult>>) => {
        const read: string[] = [];
        for await (const result of iterator) {
          if (result.type === "message-event") {
            read.push(result.msgEvent.topic);
          }
        }
        return read;
      };

      expect(await Promise.all([topics(iterator1!), topics(iterator2!)])).toEqual([
        ["topic1"],
        ["topic2"],
      ]);
      expect(mockMessageIterator.mock.calls).toEqual([
        [
          {
            topics: new Map([
              ["topic1", { topic: "topic1" }],
              ["topic2", { topic: "topic2" }],
            ]),
            consumptionType: "full",
            abort: expect.any(AbortSignal),
          },
        ],
      ]);
    });

    it("should handle iterator that yields different result types", async () => {
      const source = new TestSource();

      const mockMessageIterator = vi.fn().mockImplementation(async function* () {
        yield {
          type: "message-event",
          msgEvent: messageEvent({
            topic: "test_topic",
            receiveTime: { sec: 1, nsec: 0 },
            message: { data: BasicBuilder.string() },
            sizeInBytes: 100,
            schemaName: "test_schema",
          }),
        };
        yield {
          type: "alert",
          connectionId: 1,
          alert: { severity: "info", message: "test alert" },
        };
        yield {
          type: "stamp",
          stamp: { sec: 1, nsec: 500000000 },
        };
      });

      source.messageIterator = mockMessageIterator;

      const player = new IterablePlayer({
        source,
        enablePreload: false,
        sourceId: "test",
      });

      // Wait for initialization
      const store = new PlayerStateStore(4);
      player.setListener(async (state) => {
        await store.add(state);
      });
      await store.done;

      const iterator = player.getBatchIterator("test_topic");
      expect(iterator).toBeDefined();

      const results = [];
      for await (const result of iterator!) {
        results.push(result);
      }

      // A whole-history read shares a pass over all readers' topics: the pass's stamps are left out
      expect(results.map((result) => result.type)).toEqual(["message-event", "alert"]);
    });

    it("should handle empty iterator", async () => {
      const source = new TestSource();

      const mockMessageIterator = vi.fn().mockImplementation(async function* () {
        // Empty iterator
      });

      source.messageIterator = mockMessageIterator;

      const player = new IterablePlayer({
        source,
        enablePreload: false,
        sourceId: "test",
      });

      // Wait for initialization
      const store = new PlayerStateStore(4);
      player.setListener(async (state) => {
        await store.add(state);
      });
      await store.done;

      const iterator = player.getBatchIterator("test_topic");
      expect(iterator).toBeDefined();

      const result = await iterator!.next();
      expect(result.done).toBe(true);
    });

    it("should handle iterator errors gracefully", async () => {
      const source = new TestSource();

      const mockMessageIterator = vi.fn().mockImplementation(async function* () {
        yield {
          type: "message-event",
          msgEvent: messageEvent({
            topic: "test_topic",
            receiveTime: { sec: 1, nsec: 0 },
            message: { data: BasicBuilder.string() },
            sizeInBytes: 100,
            schemaName: "test_schema",
          }),
        };
        throw new Error("Iterator error");
      });

      source.messageIterator = mockMessageIterator;

      const player = new IterablePlayer({
        source,
        enablePreload: false,
        sourceId: "test",
      });

      // Wait for initialization
      const store = new PlayerStateStore(4);
      player.setListener(async (state) => {
        await store.add(state);
      });
      await store.done;

      const iterator = player.getBatchIterator("test_topic");
      expect(iterator).toBeDefined();

      // Should get first message
      const result1 = await iterator!.next();
      expect(result1.done).toBe(false);
      expect(result1.value.type).toBe("message-event");

      // Should throw on second call
      await expect(iterator!.next()).rejects.toThrow("Iterator error");
    });

    it("should use full consumption type", async () => {
      const source = new TestSource();

      const mockMessageIterator = vi.fn().mockImplementation(async function* () {
        yield {
          type: "message-event",
          msgEvent: messageEvent({
            topic: "test_topic",
            receiveTime: { sec: 1, nsec: 0 },
            message: { data: BasicBuilder.string() },
            sizeInBytes: 100,
            schemaName: "test_schema",
          }),
        };
      });

      source.messageIterator = mockMessageIterator;

      const player = new IterablePlayer({
        source,
        enablePreload: false,
        sourceId: "test",
      });

      // Wait for initialization
      const store = new PlayerStateStore(4);
      player.setListener(async (state) => {
        await store.add(state);
      });
      await store.done;

      await player.getBatchIterator("test_topic")?.next();

      // Verify that consumptionType is "full"
      expect(mockMessageIterator).toHaveBeenCalledWith({
        topics: expect.any(Map),
        consumptionType: "full",
        abort: expect.any(AbortSignal),
      });
    });
  });
});
