/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { compare } from "@foxglove/rostime";

import { unwrap } from "@digitalis/den/monads";
import { parseMessagePath } from "@digitalis/message-path";
import { mergeSubscriptions } from "@digitalis/suite-base/components/MessagePipeline/subscriptions";
import { SeriesConfigKey } from "@digitalis/suite-base/panels/Plot/builders/IDatasetsBuilder";
import { IndexDatasetsBuilder } from "@digitalis/suite-base/panels/Plot/builders/IndexDatasetsBuilder";
import { subscriptionsFor } from "@digitalis/suite-base/panels/Watch/compile";
import {
  initialState,
  stateReducer,
} from "@digitalis/suite-base/panels/shared/gaugeAndIndicatorStateReducer";
import {
  subscribePayloadFromMessagePath,
  topicArgSubscribePayloads,
} from "@digitalis/suite-base/players/subscribePayloadFromMessagePath";
import {
  MessageEvent,
  PlayerPresence,
  PlayerState,
  SubscribePayload,
} from "@digitalis/suite-base/players/types";

import {
  GetBackfillMessagesArgs,
  IDeserializedIterableSource,
  Initialization,
  IteratorResult,
} from "./IIterableSource";
import { IterablePlayer } from "./IterablePlayer";

const at = (topic: string, sec: number, data: unknown): MessageEvent => ({
  topic,
  schemaName: "foo",
  receiveTime: { sec, nsec: 0 },
  sizeInBytes: 0,
  message: { data },
});

/** `/b@1=3`, `/a@2=10`, `/b@3=5`: `/a@2` pairs with `/b@1` */
class Source implements IDeserializedIterableSource {
  public readonly sourceType = "deserialized";
  public constructor(private readonly events: MessageEvent[]) {}

  public async initialize(): Promise<Initialization> {
    return {
      start: { sec: 0, nsec: 0 },
      end: { sec: 5, nsec: 0 },
      topics: [
        { name: "/a", schemaName: "foo" },
        { name: "/b", schemaName: "foo" },
      ],
      topicStats: new Map(),
      profile: undefined,
      alerts: [],
      datatypes: new Map(),
      publishersByTopic: new Map(),
    };
  }

  public async *messageIterator(): AsyncIterableIterator<Readonly<IteratorResult>> {}

  public async getBackfillMessages({ topics, time }: GetBackfillMessagesArgs) {
    return [...topics.keys()].flatMap((topic) => {
      const last = this.events.findLast(
        (event) => event.topic === topic && compare(event.receiveTime, time) <= 0,
      );
      return last ? [last] : [];
    });
  }
}

/** The messages a paused seek to t=4 emits, for these subscriptions */
async function seekFrame(subscriptions: SubscribePayload[]): Promise<readonly MessageEvent[]> {
  const player = new IterablePlayer({
    source: new Source([at("/b", 1, 3), at("/a", 2, [10]), at("/b", 3, 5)]),
    enablePreload: false,
    sourceId: "test",
  });
  let last: PlayerState | undefined;
  let frame: readonly MessageEvent[] | undefined;
  player.setListener(async (state) => {
    last = state;
    if (state.activeData?.currentTime.sec === 4 && state.activeData.messages.length > 0) {
      frame = state.activeData.messages;
    }
  });
  player.setSubscriptions(mergeSubscriptions(subscriptions) as SubscribePayload[]);
  await vi.waitFor(() => {
    expect(last?.activeData).toBeDefined();
  });
  player.seekPlayback({ sec: 4, nsec: 0 });
  await vi.waitFor(() => {
    expect(frame).toBeDefined();
  });
  player.close();
  await player.isClosed;
  return frame!;
}

describe("seeking with other topics' fields as modifier arguments", () => {
  it("backfills the argument topic as of the reading message (Gauge)", async () => {
    // Given a Gauge reading `/a` minus `/b`, subscribed the way its panel subscribes
    const path = "/a.data[0].@sub(/b.data)";
    const messages = await seekFrame([
      { topic: "/a", preloadType: "partial" },
      { topic: "/b", preloadType: "partial", pairsWith: ["/a"] },
    ]);

    // When the seek frame reaches the reducer
    const state = stateReducer(initialState({ path }), { type: "frame", messages });

    // Then `/a@2` pairs with `/b@1`, as playing to t=4 would: 10 - 3
    expect(state.latestMatchingQueriedData).toBe(7);
  });

  it("backfills the argument topic as of the reading message (Plot index mode)", async () => {
    // Given a Plot series in index mode reading `/a` minus `/b`
    const value = "/a.data[:].@sub(/b.data)";
    const parsed = unwrap(parseMessagePath(value));
    const messages = await seekFrame([
      unwrap(subscribePayloadFromMessagePath(value)),
      ...topicArgSubscribePayloads(parsed),
    ]);
    const builder = new IndexDatasetsBuilder();
    builder.topicArgs.setPaths([parsed]);
    builder.setSeries([
      {
        configIndex: 0,
        parsed,
        color: "red",
        contrastColor: "blue",
        enabled: true,
        timestampMethod: "receiveTime",
        key: "0" as SeriesConfigKey,
        lineSize: 1,
        messagePath: value,
        showLine: true,
      },
    ]);

    // When the seek frame reaches the builder
    builder.handlePlayerState({
      activeData: {
        messages,
        currentTime: { sec: 4, nsec: 0 },
        startTime: { sec: 0, nsec: 0 },
        endTime: { sec: 5, nsec: 0 },
        lastSeekTime: 1,
        topics: [],
        speed: 1,
        isPlaying: false,
        topicStats: new Map(),
        datatypes: new Map(),
        totalBytesReceived: 0,
      },
      capabilities: [],
      presence: PlayerPresence.PRESENT,
      profile: undefined,
      playerId: "1",
      progress: { fullyLoadedFractionRanges: [] },
    });

    // Then the series shows 10 - 3
    const result = await builder.getViewportDatasets();
    expect(result.datasetsByConfigIndex[0]?.data.map(({ y }) => y)).toEqual([7]);
  });

  it("backfills the argument topic as of the reading message (Watch)", async () => {
    // Given a Watch row reading `/a` minus `/b`
    const path = unwrap(parseMessagePath("/a.data[0].@sub(/b.data)"));

    // When seeking with the subscriptions the Watch panel makes
    const messages = await seekFrame(subscriptionsFor([{ id: "0", path, key: "0" }]));

    // Then the frame holds `/b@1`, the message `/a@2` pairs with, besides the latest `/b@3`
    expect(messages.map((event) => `${event.topic}@${event.receiveTime.sec}`)).toEqual([
      "/b@1",
      "/a@2",
      "/b@3",
    ]);
  });
});
