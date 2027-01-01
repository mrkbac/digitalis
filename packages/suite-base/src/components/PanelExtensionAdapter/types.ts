// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import type * as Foxglove from "@foxglove/extension";
import { Time } from "@foxglove/rostime";

import {
  Immutable,
  MessageConverterAlert,
  PanelExtensionContext,
  SettingsTree,
  SubscribeMessageRangeArgs,
  Subscription,
} from "@digitalis/suite";
import { IteratorResult } from "@digitalis/suite-base/players/IterablePlayer/IIterableSource";
import type {
  KeepLiveClipArgs,
  LiveClipResult,
} from "@digitalis/suite-base/players/liveHistory/AlertClips";
import { PlayerAlert, Topic } from "@digitalis/suite-base/players/types";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";
import { InstalledMessageConverter } from "@digitalis/suite-base/types/messageConverters";

/**
 * An asset loaded from Studio's asset manager.
 */
export type Asset = {
  /** Asset URI, corresponds to the URI with which the asset was retrieved. */
  uri: string;
  /** Binary asset data. */
  data: Uint8Array;
  /** Asset type. */
  mediaType?: string;
};

export type DraggedMessagePath = {
  /** The full message path */
  path: string;
  /** The schema name of the top-level topic being dragged */
  rootSchemaName: string | undefined;
  /** True if the path represents a whole topic (no message path component). */
  isTopic: boolean;
  /** True if the path represents a primitive value inside a message. */
  isLeaf: boolean;
  /** The name of the top-level topic being dragged */
  topicName: string;
};

export type MessagePathDropStatus = {
  /** True if the panel would be able to accept this dragged message path. */
  canDrop: boolean;
  /**
   * Indicate the type of operation that would occur if this path were dropped. Used to change the
   * mouse cursor.
   */
  effect?: "replace" | "add";
  /**
   * A message to display to the user indicating what will happen when the path is dropped.
   */
  message?: string;
};

export type MessagePathDropConfig = {
  /** Called when the user drags message paths over the panel. */
  getDropStatus: (paths: readonly DraggedMessagePath[]) => MessagePathDropStatus;

  /** Called when the user drops message paths on the panel. */
  handleDrop: (paths: readonly DraggedMessagePath[]) => void;
};

/**
 * BuiltinPanelExtensionContext adds additional built-in only functionality to the PanelExtensionContext.
 *
 * These are unstable internal interfaces still in development and not yet available to 3rd party
 * extensions.
 */
export type BuiltinPanelExtensionContext = {
  /** Apply converter settings to the panel's current config before saving. */
  updatePanelSettingsEditor: (
    // Foxglove extensions pass Foxglove trees; the settings editor renders both APIs.
    settings: Immutable<SettingsTree> | Foxglove.Immutable<Foxglove.SettingsTree>,
    updateTopicSettings?: TopicSettingsUpdater,
  ) => void;

  /**
   * Like `saveState`, for values the panel picked by itself (e.g. the first topic it can show): the
   * layout doesn't count as edited.
   */
  unstable_saveDefaults?: (state: unknown) => void;

  /**
   * Fetch an asset from Studio's asset manager.
   *
   * The asset manager will determine how to fetch the asset. I.E. http(s) uris will use http requests
   * while other schemes may fall back to the data source.
   *
   * @param uri URI identifying the asset
   * @param options Addiotional options:
   *  - Optional abort signal that allows to abort fetching of the asset. Note that this
   *    might not be supported by all fetching methods.
   *  - Optional referenceUrl URL which may be used to resolve package:// URIs
   *  - Optional denyAppOrigin which refuses addresses of the app itself, also when `uri` only
   *    resolves or redirects to one. For extensions that run separately from the app.
   * @returns
   */
  unstable_fetchAsset: (
    uri: string,
    options?: { signal?: AbortSignal; referenceUrl?: string; denyAppOrigin?: boolean },
  ) => Promise<Asset>;

  /**
   * Updates the configuration for message path drag & drop support. A value of `undefined`
   * indicates that the panel does not accept any dragged message paths.
   */
  unstable_setMessagePathDropConfig: (config: MessagePathDropConfig | undefined) => void;

  /**
   * Set or clear an app-level alert on behalf of this panel. The alert is surfaced in the app
   * notifications UI. `alertId` scopes the alert within this panel; alerts are namespaced per
   * panel and automatically cleared when the panel unmounts. Passing `undefined` for `alert`
   * clears the alert with the given `alertId`.
   */
  unstable_setAlert?: (alertId: string, alert: Immutable<PlayerAlert> | undefined) => void;

  /**
   * `PanelExtensionContext.unstable_subscribeMessageRange`, with options only built-in panels use
   * (see BuiltinRangeOptions).
   */
  unstable_subscribeMessageRange: (args: BuiltinRangeArgs) => () => void;

  /**
   * The topic this panel is about right now (e.g. the image it shows): while the panel is focused,
   * the playback bar steps by its messages. Without a call, a panel subscribed to exactly one topic
   * is about that one.
   */
  unstable_setStepTopic?: (topic: string | undefined) => void;

  /**
   * Pause playback, at `at` if it is given: playback is often past it already. Of several panels
   * that pause in one frame, the earliest time wins. Does nothing while playback is paused or can't
   * be controlled. Returns whether it paused.
   */
  unstable_pausePlayback?: (at?: Time) => boolean;

  /**
   * Keep the time around an alert of a live session as a file (see Player.keepLiveClip), by default
   * around now. Resolves to undefined for recordings, which have it already.
   */
  unstable_keepLiveClip?: (
    args: Omit<KeepLiveClipArgs, "at"> & { at?: Time },
  ) => Promise<LiveClipResult | undefined>;

  /** Whether playback left out messages since the last seek, e.g. at a high speed */
  unstable_hasSkippedMessages?: () => boolean;

  /** All schemas of the data source and its topics, for panels that can't read them one by one */
  unstable_getSchemas?: () =>
    | { schemas: Immutable<RosDatatypes>; topics: Immutable<Topic[]> }
    | undefined;

  /** `PanelExtensionContext.subscribe`, with `pairsWith` (see BuiltinSubscription) */
  subscribe(topics: string[]): void;
  subscribe(subscriptions: BuiltinSubscription[]): void;
} & Omit<
  PanelExtensionContext,
  "updatePanelSettingsEditor" | "unstable_subscribeMessageRange" | "subscribe"
>;

/**
 * A subscription to a topic read as another topic's modifier arguments, e.g. `/b` in
 * `/a.data.@sub(/b.data)`: `pairsWith` names the reading topics (SubscribePayload.pairsWith)
 */
export type BuiltinSubscription = Subscription & { pairsWith?: string[] };

/**
 * The context the adapter hands to every panel: the Lichtblick API, the built-in extras, and the
 * whole `@foxglove/extension` panel API so Foxglove-built extensions work. Typing the runtime
 * object with this makes tsc enforce Foxglove compatibility; it is not part of `@digitalis/suite`.
 */
export type ExtensionPanelContext = BuiltinPanelExtensionContext & Foxglove.PanelExtensionContext;

/** Sent to the panel's element when the app's color scheme changed */
export const PANEL_THEME_CHANGE_EVENT = "panel-theme-change";

export type TopicSettingsUpdater = (
  updateSettings: (config: { topics: Record<string, unknown> }) => void,
) => void;

export type MessageConverterAlertHandler = (
  converter: InstalledMessageConverter,
  alert: MessageConverterAlert,
  alertId?: string,
) => void;

/** Range read options only built-in panels use; extensions get the defaults */
export type BuiltinRangeOptions = {
  /** Let read errors reach the iterator; by default the range just ends early */
  rethrowErrors?: boolean;
  /**
   * Read the history around the playhead first, then earlier and later history window by window
   * (see BatchIteratorOptions.playheadFirst). Each batch is in receive-time order and lies
   * entirely before or entirely after every message of earlier batches, so a consumer that keeps
   * messages sorted puts each batch in at its time. Without it, batches come in receive-time order.
   */
  playheadFirst?: boolean;
  /**
   * On a live source, read what the player keeps of the session (see
   * BatchIteratorOptions.liveHistory) when it has no recorded range. `onNewRangeIterator` is told
   * so: live frames then go on after the history (see LiveHistoryRead).
   */
  liveHistory?: boolean;
};

/** What a built-in panel's range iterator reads */
export type RangeIteratorInfo = {
  /** The session's live history so far, not a recording: later messages come as live frames */
  liveHistory: boolean;
};

/** `subscribeMessageRange` arguments of built-in panels */
export type BuiltinRangeArgs = Omit<SubscribeMessageRangeArgs, "onNewRangeIterator"> &
  BuiltinRangeOptions & {
    onNewRangeIterator: (
      batchIterator: Parameters<SubscribeMessageRangeArgs["onNewRangeIterator"]>[0],
      info?: RangeIteratorInfo,
    ) => Promise<void>;
  };

export type CreateMessageRangeIteratorParams = {
  topic: string;
  convertTo?: string;
  rawBatchIterator: AsyncIterableIterator<Readonly<IteratorResult>>;
  sortedTopics: readonly Topic[];
  messageConverters: readonly InstalledMessageConverter[];
  emitAlert?: MessageConverterAlertHandler;
  /** Rethrow read errors to the consumer instead of only logging them and ending the range */
  rethrowErrors?: boolean;
  /** Split batches so each lies entirely before or after the messages of earlier batches */
  playheadFirst?: boolean;
  /** Called once the iterable stops: read to its end, failed, or the consumer stopped */
  onEnd?: () => void;
};
