// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Time } from "@foxglove/rostime";

import type { IWritable } from "@digitalis/mcap-core";
import { Immutable, MessageEvent, Metadata, ParameterValue } from "@digitalis/suite";
import { BuiltinPanelExtensionContext } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { IteratorResult } from "@digitalis/suite-base/players/IterablePlayer/IIterableSource";
import type {
  CoverageSpan,
  TopicCoverageArgs,
} from "@digitalis/suite-base/players/IterablePlayer/shared/topicCoverage";
import type {
  KeepLiveClipArgs,
  LiveClipResult,
} from "@digitalis/suite-base/players/liveHistory/AlertClips";
import {
  BatchIteratorOptions,
  AdvertiseOptions,
  PlayerState,
  PublishPayload,
  SubscribePayload,
  Topic,
  InspectionIteratorOptions,
} from "@digitalis/suite-base/players/types";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

type ResumeFrame = () => void;
export type MessagePipelineContext = Immutable<{
  playerState: PlayerState;
  sortedTopics: Topic[];
  sortedServices: string[];
  datatypes: RosDatatypes;
  subscriptions: SubscribePayload[];
  messageEventsBySubscriberId: Map<string, MessageEvent[]>;
  setSubscriptions: (id: string, subscriptionsForId: Immutable<SubscribePayload[]>) => void;
  setPublishers: (id: string, publishersForId: AdvertiseOptions[]) => void;
  setParameter: (key: string, value: ParameterValue) => void;
  publish: (request: PublishPayload) => void;
  getMetadata: () => ReadonlyArray<Readonly<Metadata>>;
  callService: (service: string, request: unknown) => Promise<unknown>;
  fetchAsset: BuiltinPanelExtensionContext["unstable_fetchAsset"];
  startPlayback?: () => void;
  pausePlayback?: () => void;
  playUntil?: (time: Time) => void;
  setPlaybackSpeed?: (speed: number) => void;
  seekPlayback?: (time: Time) => void;
  /** When recordings are compared: see Player.setCompareOffsets */
  setCompareOffsets?: (offsetsSec: readonly number[], request: number) => void;
  exportLiveHistory?: (writable: IWritable) => Promise<void>;
  keepLiveClip?: (args: KeepLiveClipArgs) => Promise<LiveClipResult>;
  // Don't render the next frame until the returned function has been called.
  pauseFrame: (name: string) => ResumeFrame;
  getBatchIterator: (
    topic: string,
    options?: BatchIteratorOptions,
  ) => AsyncIterableIterator<Readonly<IteratorResult>> | undefined;
  /**
   * Inspect topics in one pass without decoding; see Player.getInspectionIterator. Returns
   * undefined when any topic has no stored records, e.g. a user-script or converter output: only
   * recorded (physical) topics can be inspected. Creating the iterator reads nothing.
   */
  getInspectionIterator?: (
    topics: readonly string[],
    options?: InspectionIteratorOptions,
  ) => AsyncIterableIterator<Readonly<IteratorResult>> | undefined;
  /** When a recorded topic has messages; see Player.getTopicCoverage */
  getTopicCoverage?: (args: TopicCoverageArgs) => Promise<CoverageSpan[] | undefined>;
  /**
   * The newest message up to the current time on each topic `subscriberId` subscribes to, as far as
   * the player sent one. A paused player's frame only has the topics of that moment.
   */
  getLastMessages: (subscriberId: string) => readonly MessageEvent[];
  // Read the most recent message on `topic` at or before `time`, independent of the current
  // playback position. Resolves to `undefined` if unsupported (e.g. live data sources) or if no
  // matching message exists.
  getMessageAtTime: (
    topic: string,
    time: Time,
    abortSignal?: AbortSignal,
  ) => Promise<MessageEvent | undefined>;
}>;
