// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { Time } from "@foxglove/rostime";

import type { IWritable } from "@digitalis/mcap-core";
import { Immutable } from "@digitalis/suite";
import type { MessageEvent as SuiteMessageEvent, Metadata, ParameterValue } from "@digitalis/suite";
import { Asset } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import {
  GetBackfillMessagesArgs,
  IteratorResult,
} from "@digitalis/suite-base/players/IterablePlayer/IIterableSource";
import type {
  CoverageSpan,
  TopicCoverageArgs,
} from "@digitalis/suite-base/players/IterablePlayer/shared/topicCoverage";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import type {
  KeepLiveClipArgs,
  LiveClipResult,
} from "@digitalis/suite-base/players/liveHistory/AlertClips";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";
import { Range } from "@digitalis/suite-base/util/ranges";
import { NotificationSeverity } from "@digitalis/suite-base/util/sendNotification";

// re-exported until other import sites are updated from players/types to @digitalis/suite
/** The extension API MessageEvent plus internal fields that are not part of the extension API. */
export type MessageEvent<T = unknown> = SuiteMessageEvent<T> & {
  /** Exact serialized payload size before decoding, when supplied by the data source. */
  serializedSizeInBytes?: number;
  /** Opaque identifier of a recording record, stable across reads in the same player. */
  recordId?: string;
  /**
   * The receive time as recorded, when `receiveTime` was shifted to line up compared recordings.
   * Stamps in the message are not shifted, so compare them with this.
   */
  recordedTime?: Time;
  /** An installed extension converted it: later it can give another message for the same record */
  isConvertedByExtension?: boolean;
};

export type TopicSelection = Map<string, SubscribePayload>;

// A `Player` is a class that manages playback state. It manages subscriptions,
// current time, which topics and datatypes are available, and so on.
// For more details, see the types below.

/** Options of {@link Player.getBatchIterator} */
export type BatchIteratorOptions = {
  /** Inclusive start, in log time; the source's start when omitted */
  start?: Time;
  /** Inclusive end, in log time; the source's end when omitted */
  end?: Time;
  /**
   * Read the whole history around the playhead first, then window by window earlier and later
   * history: each window in receive-time order, and each entirely before or entirely after all
   * messages delivered before it. Players that can't read this way read in receive-time order,
   * which also meets this. Ignored for reads of part of the recording (start or end set).
   */
  playheadFirst?: boolean;
  /**
   * Live sources only, opt-in: read what the player keeps of the session (its live history) up to
   * the newest message delivered to panels, instead of returning undefined. Off by default because
   * most range readers take "has a range" to mean "is a complete recording".
   */
  liveHistory?: boolean;
  /**
   * With `liveHistory`: also messages received but not delivered to panels yet, as while the user
   * looks at an earlier moment. For finding messages to seek to; a reader that also takes live
   * frames would get them twice.
   */
  includeUndelivered?: boolean;
};

export type InspectionIteratorOptions = {
  start?: Time;
  end?: Time;
  /**
   * Decode the messages and return these top-level fields of each. A message that can't be decoded
   * is returned without a payload.
   */
  fields?: readonly string[];
};

export type SetSubscriptionsOptions = {
  /**
   * What a paused recording loads. Unset: when topics or fields changed, the current moment as a
   * whole, as for a seek, so that all panels start over. "missing": only topics or fields it has not
   * sent for the current moment, so that panels keep what they show.
   */
  load?: "missing";
  /** With "missing": topics to send again although it has sent them, e.g. a script's inputs */
  resend?: readonly string[];
};

export interface Player {
  // The main way to get information out the player is to set a listener. This listener will be
  // called whenever the PlayerState changes, so that we can render the new state to the UI. Users
  // should return a promise from the listener that resolves when the UI has finished updating, so
  // that we don't get overwhelmed with new state that we can't keep up with. The Player is
  // responsible for appropriately throttling based on when we resolve this promise.
  setListener(listener: (playerState: PlayerState) => Promise<void>): void;
  // Close the player; i.e. terminate any connections it might have open.
  close(): void;
  // Set a new set of subscriptions/advertisers. This might trigger fetching
  // new data, which might in turn trigger a backfill of messages. `generation` numbers the call,
  // see PlayerStateActiveData.subscriptionGeneration.
  setSubscriptions(
    subscriptions: Immutable<SubscribePayload[]>,
    generation?: number,
    options?: SetSubscriptionsOptions,
  ): void;
  setPublishers?(publishers: AdvertiseOptions[]): void;
  // Modify a remote parameter such as a rosparam.
  setParameter(key: string, value: ParameterValue): void;
  // If the Player supports publishing (i.e. PlayerState#capabilities contains
  // PlayerCapabilities.advertise), publish a message.
  publish(request: PublishPayload): void;
  // If the player support service calls (i.e. PlayerState#capabilities contains PlayerCapabilities.callServices)
  // this will make a service call to the named service with the request payload.
  callService(service: string, request: unknown): Promise<unknown>;
  // Asset fetching. Available if `capabilities` contains PlayerCapabilities.assets.
  fetchAsset?(uri: string): Promise<Asset>;
  // Basic playback controls. Available if `capabilities` contains PlayerCapabilities.playbackControl.
  startPlayback?(): void;
  pausePlayback?(): void;
  seekPlayback?(time: Time): void;
  playUntil?(time: Time): void;
  // Seek to a particular time. Might trigger backfilling.
  // If the Player supports non-real-time speeds (i.e. PlayerState#capabilities contains
  // PlayerCapabilities.setSpeed), set that speed. E.g. 1.0 is real time, 0.2 is 20% of real time.
  setPlaybackSpeed?(speedFraction: number): void;
  setGlobalVariables?(globalVariables: GlobalVariables): void;
  getMetadata?: () => ReadonlyArray<Readonly<Metadata>>;
  // Create a batch iterator for streaming messages. Available for data source players that support message iteration.
  getBatchIterator: (
    topic: string,
    options?: BatchIteratorOptions,
  ) => AsyncIterableIterator<Readonly<IteratorResult>> | undefined;
  /**
   * Inspect topics in one pass without decoding; returned events omit message payloads, except for
   * the requested `fields`. Returns undefined when any topic has no stored records, e.g. a
   * user-script or converter output: only recorded (physical) topics can be inspected. Creating the
   * iterator reads nothing.
   */
  getInspectionIterator?: (
    topics: readonly string[],
    options?: InspectionIteratorOptions,
  ) => AsyncIterableIterator<Readonly<IteratorResult>> | undefined;
  /**
   * When a recorded topic has messages, found without reading them (see
   * IIterableSource.getTopicCoverage). Undefined if that isn't known, as for live data.
   */
  getTopicCoverage?(args: TopicCoverageArgs): Promise<CoverageSpan[] | undefined>;
  // Read the most recent message per topic at or before a given time, independent of the current
  // playback position. Not available for live/real-time data sources.
  getBackfillMessages?(args: GetBackfillMessagesArgs): Promise<MessageEvent[]>;
  /**
   * When recordings are compared (see PlayerStateActiveData.compareSides): move each side by
   * `offsetsSec[i]` seconds on top of aligning all sides to start together. `request` numbers the
   * call; once applied, it is published as PlayerStateActiveData.compareRequest.
   */
  setCompareOffsets?(offsetsSec: readonly number[], request: number): void;
  /** Write the rolling live history to an MCAP file. Available with PlayerCapabilities.liveHistory. */
  exportLiveHistory?(writable: IWritable): Promise<void>;
  /**
   * Keep the time around an alert of a live session as a file among the live recordings. Resolves
   * once it is written. Available with PlayerCapabilities.liveHistory.
   */
  keepLiveClip?(args: KeepLiveClipArgs): Promise<LiveClipResult>;
  /**
   * Live sources: the state panels were shown on `topics`, for a panel that subscribes to a topic
   * others already get: each topic's last message, and for transform topics the last one per child
   * frame, so it gets every publisher's latched transforms. Without it (or for a topic it returns
   * nothing for) the panel gets the topic's last message.
   */
  getLiveState?(topics: ReadonlySet<string>): MessageEvent[];
}

export enum PlayerPresence {
  NOT_PRESENT = "NOT_PRESENT",
  INITIALIZING = "INITIALIZING",
  RECONNECTING = "RECONNECTING",
  BUFFERING = "BUFFERING",
  PRESENT = "PRESENT",
  ERROR = "ERROR",
}

export type PlayerAlert = {
  severity: NotificationSeverity;
  message: string;
  error?: Error;
  tip?: string;
  /** Actionable help the UI renders in place of the plain-text tip. */
  guide?: PlayerAlertGuide;
  /** The file's index is still being built: its time range and message counts will still grow. */
  indexing?: boolean;
};

/** A browser blocked a ws:// connection from this https page (mixed content). */
export type PlayerAlertGuide = { type: "wsMixedContent"; url: string };

export type PlayerURLState = Immutable<{
  sourceId: string;
  parameters?: Record<string, string | string[]>;
}>;

export type PlayerState = {
  // Information about the player's presence or connection status, for the UI to show a loading indicator.
  presence: PlayerPresence;

  // Show some sort of progress indication in the playback bar; see `type Progress` for more details.
  progress: Progress;

  // Capabilities of this particular `Player`, which are not shared across all players.
  // See `const PlayerCapabilities` for more details.
  capabilities: (typeof PLAYER_CAPABILITIES)[keyof typeof PLAYER_CAPABILITIES][];

  /**
   * Identifies the semantics of the data being played back, such as which topics or parameters are
   * semantically meaningful or normalization conventions to use. This typically maps to a shorthand
   * identifier for a robotics framework such as "ros1" or "ros2". See the MCAP profiles
   * concept at <https://github.com/foxglove/mcap/blob/main/docs/specification/appendix.md#well-known-profiles>.
   */
  profile: string | undefined;

  // A unique id for this player (typically a UUID generated on construction). This is used to clear
  // out any data when switching to a new player.
  playerId: string;

  // String name for the player
  // The player could set this value to represent the current connection, name, ports, etc.
  name?: string;

  // Surface issues during playback or player initialization
  alerts?: PlayerAlert[];

  // The actual data to render panels with. Can be empty during initialization, until all this data
  // is known. See `type PlayerStateActiveData` for more details.
  activeData?: PlayerStateActiveData;

  /** State to serialize into the active URL. */
  urlState?: PlayerURLState;
};

export type PlayerStateActiveData = {
  // An array of (ROS-like) messages that should be rendered. Should be ordered by `receiveTime`,
  // and should be immediately following the previous array of messages that was emitted as part of
  // this state. If there is a discontinuity in messages, `lastSeekTime` should be different than
  // the previous state. Panels collect these messages using the `PanelAPI`.
  messages: readonly MessageEvent[];
  totalBytesReceived: number; // always-increasing

  // The current playback position, which will be shown in the playback bar. This time should be
  // equal to or later than the latest `receiveTime` in `messages`. Why not just use
  // `last(messages).receiveTime`? The reason is that the data source (e.g. ROS bag) might have
  // empty sections, i.e. `messages` can be empty, but we still want to be able to show a playback
  // cursor moving forward during these regions.
  currentTime: Time;

  // The start time to show in the playback bar. Every `message.receiveTime` (and therefore
  // `currentTime`) has to later than or equal to `startTime`.
  startTime: Time;

  // The end time to show in the playback bar. Every `message.receiveTime` (and therefore
  // `currentTime`) has to before than or equal to `endTime`.
  endTime: Time;

  // Whether or not we're currently playing back. Controls the play/pause icon in the playback bar.
  // It's still allowed to emit `messages` even when not playing (e.g. when doing a backfill after
  // a seek).
  isPlaying: boolean;

  // If the Player supports non-real-time speeds (i.e. PlayerState#capabilities contains
  // PlayerCapabilities.setSpeed), this represents that speed as a fraction of real time.
  // E.g. 1.0 is real time, 0.2 is 20% of real time.
  speed: number;

  /** Whether playback left out messages since they were last loaded, e.g. at a high speed */
  hasSkippedMessages?: boolean;

  // The last time a seek / discontinuity in messages happened. This will clear out data within
  // `PanelAPI` so we're not looking at stale data.
  lastSeekTime: number;

  // A list of topics that panels can subscribe to. This list may change across states,
  // but when a topic is removed from the list we should treat it as a seek (i.e. lastSeekTime
  // should be bumped). Also, no messages are allowed to be emitted which have a `topic` field that
  // isn't represented in this list. Finally, every topic must have a `datatype` which is actually
  // present in the `datatypes` field (see below).
  topics: Topic[];

  // A map of topic names to topic statistics, such as message count. This should be treated as a
  // sparse list that may be missing some or all topics, depending on the active data source and its
  // current state.
  topicStats: Map<string, TopicStats>;

  /** Container facts from each physical MCAP file, independent of playback. */
  recordingFiles?: readonly RecordingFileInfo[];

  /** When recordings are compared: one entry per side, in prefix order (/a, /b, …) */
  compareSides?: readonly CompareSide[];
  /** The `request` of the last setCompareOffsets call the published sides include */
  compareRequest?: number;
  /**
   * The `generation` of the setSubscriptions call `messages` were loaded for, by a player that
   * slices messages to the subscribed `fields`. Unset: messages are whole.
   */
  subscriptionGeneration?: number;

  // A complete list of ROS datatypes. Allowed to change. But it must always be "complete" (every
  // topic must refer to a datatype that is present in this list, every datatypes that refers to
  // another datatype must refer to a datatype that is present in this list).
  datatypes: RosDatatypes;

  // A map of topic names to the set of publisher IDs publishing each topic.
  publishedTopics?: Map<string, Set<string>>;

  // A map of topic names to the set of subscriber IDs subscribed to each topic.
  subscribedTopics?: Map<string, Set<string>>;

  // A map of service names to service provider IDs that provide each service.
  services?: Map<string, Set<string>>;

  // A map of service names to their request/response schema names, for services whose types are
  // known. The schema definitions are included in `datatypes`.
  serviceTypes?: Map<string, ServiceTypeInfo>;

  // A map of parameter names to parameter values, used to describe remote parameters such as
  // rosparams.
  parameters?: Map<string, ParameterValue>;

  /** Live sources with a rolling history: the connection and what the history holds. */
  liveStats?: LiveStats;
};

export type LiveStats = {
  /** Wall time (ms since epoch) the current connection was opened. */
  connectedAtMs?: number;
  historyMessages: number;
  historyBytes: number;
  historyLimitBytes: number;
};

export type ServiceTypeInfo = {
  // Service type name, e.g. "std_srvs/srv/SetBool".
  type: string;
  requestSchemaName?: string;
  responseSchemaName?: string;
};

// Represents a ROS topic, though the actual data does not need to come from a ROS system.
export type Topic = {
  // Of ROS topic format, i.e. "/some/topic". We currently depend on this slashes format a bit in
  // `<MessageHistroy>`, though we could relax this and support arbitrary strings. It's nice to have
  // a consistent representation for topics that people recognize though.
  name: string;
  // Name of the datatype (see `type PlayerStateActiveData` for details).
  schemaName: string | undefined;
  // Name of the topic before topic aliasing, if any.
  aliasedFromName?: string;
};

export type TopicWithSchemaName = Topic & { schemaName: string };

/** One side of a comparison: a recording (or a merged folder of them) on the shared timeline */
export type CompareSide = {
  /** Topic prefix of this side, e.g. "/a" */
  prefix: string;
  /** Display name, e.g. the folder or file name */
  name: string;
  /** Time range in the recording's own clock */
  start: Time;
  end: Time;
  /** Where `start` lies on the shared timeline: shared time = own time - start + sharedStart */
  sharedStart: Time;
  /** Seconds the side is moved by on top of aligning all sides to start together */
  offsetSec: number;
};

export type RecordingFileInfo = {
  /** File name, or the last path segment of a remote URL. */
  name?: string;
  /** When recordings are compared: the prefix this file's topics are shown under, e.g. "/a" */
  topicPrefix?: string;
  sizeBytes?: number;
  /**
   * Tells this version of the file apart from others, for caches of results computed from it:
   * name, size and modification time of a local file, or URL, version and size of a remote one.
   * Absent while the file may still change (being written or indexed).
   */
  identity?: string;
  /** Time range of this file's messages. */
  start?: Time;
  end?: Time;
  /** Topics of this file that are left out, see DataSourceArgs.hiddenTopics */
  hiddenTopics?: readonly string[];
  /** Holds only static transforms, which apply from the start of the other files */
  appliesFromStart?: boolean;
  library: string;
  /** Read through the file's own complete index (not rebuilt, not still being written) */
  footerIndexed?: boolean;
  channels: {
    id: number;
    topic: string;
    /** When recordings are compared: the topic's name in the recording, before prefixing */
    originalTopic?: string;
    schemaName?: string;
    messageEncoding: string;
    schemaEncoding?: string;
    metadata: Record<string, string>;
  }[];
  schemaCount: number;
  compression: {
    format: string;
    compressedBytes: number;
    uncompressedBytes: number;
  }[];
  attachments: {
    name: string;
    mediaType: string;
    sizeBytes: number;
    /** Byte offset of the attachment's record in the file, to read it without the summary */
    offset: number;
  }[];
};

export type TopicStats = {
  // The number of messages observed on the topic.
  numMessages: number;
  // Timestamp of the first observed message on this topic. Only set for static data sources such as
  // local files or servers that provide a fixed set of data.
  firstMessageTime?: Time;
  // Timestamp of the last observed message on this topic. Only set for static data sources such as
  // local files or servers that provide a fixed set of data.
  lastMessageTime?: Time;
  // When the last message arrived, as `Date.now()`. Only set for live connections.
  lastReceivedMs?: number;
};

type RosTypedArray =
  | Int8Array
  | Uint8Array
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array;

type RosSingularField = number | string | boolean | RosObject | undefined; // No time -- consider it a message.
export type RosValue = RosSingularField | readonly RosSingularField[] | RosTypedArray | null;

export type RosObject = Readonly<{
  [property: string]: RosValue;
}>;

// For each memory block we store the actual messages (grouped by topic), and a total byte size of
// the underlying ArrayBuffers.
export type MessageBlock = {
  readonly messagesByTopic: {
    readonly [topic: string]: MessageEvent[];
  };
  /**
   * Indicates which topics are yet to be fully loaded for this block. Can be used to track the
   * progress of block loading. For a fully loaded block this will be empty or undefined.
   */
  needTopics?: TopicSelection;
  readonly sizeInBytes: number;
};

export type BlockCache = {
  blocks: readonly (MessageBlock | undefined)[];
  startTime: Time;
};

// Contains different kinds of progress indications
export type Progress = Readonly<{
  // Indicate which ranges are loaded
  fullyLoadedFractionRanges?: Range[];

  // A raw view into the cached binary data stored by the MemoryCacheDataProvider. Only present when
  // using the RandomAccessPlayer.
  readonly messageCache?: BlockCache;

  /** Memory usage information, e.g. the memory size occupied by preloaded or buffered messages. */
  readonly memoryInfo?: Record<string, number>;
}>;

export type SubscriptionPreloadType =
  | "full" // Fetch messages for the entire content range.
  | "partial"; // Fetch messages as needed.

/**
 * Represents a subscription to a single topic, for use in `setSubscriptions`.
 */
export type SubscribePayload = {
  /**
   * The name of the topic to subscribe to.
   */
  topic: string;
  /**
   * If defined the source will return only these fields from messages.
   * Otherwise entire messages will be returned.
   */
  fields?: string[];
  /**
   * Defines the range of messages to subscribe to.
   */
  preloadType?: SubscriptionPreloadType;

  /**
   * Topics whose messages read this topic's fields as modifier arguments, e.g. `/a` for `/b` in
   * `/a.data.@sub(/b.data)`. Each of their messages pairs with this topic's message received last
   * at or before it, so a seek also backfills this topic as of their backfilled messages.
   */
  pairsWith?: string[];

  /**
   * Optional sampling request for message delivery.
   * This describes subscriber compatibility only.
   *
   * Important: This is only a request. MessagePipeline may strip this at merge time unless
   * the merged internal subscription is explicitly authorized.
   */
  samplingRequest?: {
    mode: "latest-per-render-tick";
  };
};

/**
 * Internal MessagePipeline variant of SubscribePayload.
 *
 * `samplingAuthorized` is intentionally not available on public SubscribePayload.
 * Trusted pipeline code may set this flag to indicate that at least one subscriber path is
 * verified as safe for sampling.
 *
 * During merge, MessagePipeline removes sampling requests unless this flag is present on the
 * merged subscription.
 */
export type InternalSubscribePayload = SubscribePayload & {
  samplingAuthorized?: true;
};

// Represents a single topic publisher, for use in `setPublishers`.
export type AdvertiseOptions = {
  /** The topic name */
  topic: string;

  /** The schema name */
  schemaName: string;

  /** Additional player-specific advertise options */
  options?: Record<string, unknown>;
};

// The actual message to publish.
export type PublishPayload = { topic: string; msg: Record<string, unknown> };
