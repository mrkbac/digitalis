// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { compare, Time } from "@foxglove/rostime";
import i18next from "i18next";
import * as _ from "lodash-es";
import { RefObject } from "react";
import { createStore, StoreApi } from "zustand";
import { shallow } from "zustand/shallow";

import { Condvar } from "@digitalis/den/async";
import { Immutable, MessageEvent } from "@digitalis/suite";
import { mergeSubscriptions } from "@digitalis/suite-base/components/MessagePipeline/subscriptions";
import { isPreviewFrame } from "@digitalis/suite-base/components/PlaybackControls/scrubPreview";
import type { TopicCoverageArgs } from "@digitalis/suite-base/players/IterablePlayer/shared/topicCoverage";
import { isRecordingSource, PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { subscriptionCovers } from "@digitalis/suite-base/players/subscriptionEquality";
import {
  BatchIteratorOptions,
  AdvertiseOptions,
  Player,
  PlayerPresence,
  PlayerState,
  SubscribePayload,
  InspectionIteratorOptions,
} from "@digitalis/suite-base/players/types";
import { proxiedFetch } from "@digitalis/suite-base/util/httpProxy";
import { localResourceFolders } from "@digitalis/suite-base/util/localResourceFolders";
import { toError } from "@digitalis/suite-base/util/toError";

import { FramePromise } from "./pauseFrameForPromise";
import { MessagePipelineContext } from "./types";

export function defaultPlayerState(player?: Player): PlayerState {
  return {
    // when there is a player we default to initializing, to prevent thrashing in the UI when
    // the player is initialized.
    presence: player ? PlayerPresence.INITIALIZING : PlayerPresence.NOT_PRESENT,
    progress: {},
    capabilities: [],
    profile: undefined,
    playerId: "",
    activeData: undefined,
  };
}

type CachedMessageEvent = {
  messageEvent: MessageEvent;
  fields: Immutable<SubscribePayload>["fields"];
};

export type MessagePipelineInternalState = {
  dispatch: (action: MessagePipelineStateAction) => void;

  /** Reset public and private state back to initial empty values */
  reset: () => void;

  player?: Player;

  /** used to keep track of whether we need to update public.startPlayback/playUntil/etc. */
  lastCapabilities: string[];
  /** Preserves reference equality of subscriptions to minimize player subscription churn. */
  subscriptionsById: Map<string, Immutable<SubscribePayload[]>>;
  /** Numbers each change of `public.subscriptions`; the player gets it with them. */
  subscriptionGeneration: number;
  /**
   * The subscriptions of generations a player may still be loading messages for, to tell which
   * fields the messages of a frame stamped with an older generation were sliced to.
   */
  subscriptionsByGeneration: Map<number, Immutable<SubscribePayload[]>>;
  publishersById: { [key: string]: AdvertiseOptions[] };
  allPublishers: AdvertiseOptions[];
  /**
   * A map of topic name to the IDs that are subscribed to that topic. Incoming messages
   * are bucketed by ID so only the messages a panel subscribed to are sent to it.
   *
   * Note: Even though we avoid storing the same ID twice in the array, we use an array rather than
   * a Set because iterating over array elements is faster than iterating a Set and the "hot" path
   * for dispatching messages needs to iterate over the array of IDs.
   */
  subscriberIdsByTopic: Map<string, string[]>;
  /**
   * The last message emitted by the player on each topic, to hand to panels that subscribe later
   * before falling back to player backfill. `fields` are the fields it was sliced to (undefined:
   * the whole message), so a panel that needs more fields never gets a sliced message.
   */
  lastMessageEventByTopic: Map<string, CachedMessageEvent>;
  /**
   * Video topics that panels subscribed to after their frame was sent, and those panels: they need
   * the frames since the keyframe, which the player sends again. Only filled for quiet subscriptions.
   */
  waitingForKeyframe: ReadonlyMap<string, ReadonlySet<string>>;
  /** While above 0, subscription changes leave the other panels alone (see useQuietSubscriptions) */
  quietSubscriberCount: number;
  /** Function to call when react render has completed with the latest state */
  renderDone?: () => void;

  /** Part of the state that is exposed to consumers via useMessagePipeline */
  public: MessagePipelineContext;
};

type UpdateSubscriberAction = {
  type: "update-subscriber";
  id: string;
  payloads: Immutable<SubscribePayload[]>;
};
type UpdatePlayerStateAction = {
  type: "update-player-state";
  playerState: PlayerState;
  renderDone?: () => void;
};

export type MessagePipelineStateAction =
  | UpdateSubscriberAction
  | UpdatePlayerStateAction
  | { type: "set-publishers"; id: string; payloads: AdvertiseOptions[] };

export function createMessagePipelineStore({
  promisesToWaitForRef,
  initialPlayer,
}: {
  promisesToWaitForRef: RefObject<FramePromise[]>;
  initialPlayer: Player | undefined;
}): StoreApi<MessagePipelineInternalState> {
  return createStore((set, get) => ({
    player: initialPlayer,
    publishersById: {},
    allPublishers: [],
    subscriptionsById: new Map(),
    subscriptionGeneration: 0,
    waitingForKeyframe: new Map(),
    quietSubscriberCount: 0,
    subscriptionsByGeneration: new Map(),
    subscriberIdsByTopic: new Map(),
    lastMessageEventByTopic: new Map(),
    lastCapabilities: [],

    dispatch(action) {
      set((state) => reducer(state, action));
    },

    reset() {
      set((prev) => ({
        ...prev,
        publishersById: {},
        allPublishers: [],
        subscriptionsById: new Map(),
        waitingForKeyframe: new Map(),
        quietSubscriberCount: 0,
        subscriptionsByGeneration: new Map(),
        subscriberIdsByTopic: new Map(),
        lastMessageEventByTopic: new Map(),
        lastCapabilities: [],
        public: {
          ...prev.public,
          playerState: defaultPlayerState(),
          messageEventsBySubscriberId: new Map(),
          subscriptions: [],
          sortedTopics: [],
          sortedServices: [],
          datatypes: new Map(),
          startPlayback: undefined,
          playUntil: undefined,
          pausePlayback: undefined,
          setPlaybackSpeed: undefined,
          seekPlayback: undefined,
          setCompareOffsets: undefined,
          exportLiveHistory: undefined,
          keepLiveClip: undefined,
        },
      }));
    },

    public: {
      playerState: defaultPlayerState(initialPlayer),
      messageEventsBySubscriberId: new Map(),
      subscriptions: [],
      sortedTopics: [],
      sortedServices: [],
      datatypes: new Map(),
      setSubscriptions(id, payloads) {
        get().dispatch({ type: "update-subscriber", id, payloads });
      },
      setPublishers(id, payloads) {
        get().dispatch({ type: "set-publishers", id, payloads });
        get().player?.setPublishers?.(get().allPublishers);
      },
      setParameter(key, value) {
        get().player?.setParameter(key, value);
      },
      publish(payload) {
        get().player?.publish(payload);
      },
      async callService(service, request) {
        const player = get().player;
        if (!player) {
          throw new Error("callService called when player is not present");
        }
        return await player.callService(service, request);
      },
      async fetchAsset(uri, options) {
        const { protocol } = new URL(uri);
        const player = get().player;

        if (protocol === "package:" || protocol === "local-asset:") {
          const asset = await localResourceFolders.fetchAsset(uri, options);
          if (asset) {
            return asset;
          }
        }

        if (protocol === "package:") {
          const pkgPath = uri.slice("package://".length);
          const pkgName = pkgPath.split("/")[0];

          // Fall back to the options below if the asset couldn't be loaded through the player.
          let playerError: Error | undefined;
          if (player?.fetchAsset) {
            try {
              return await player.fetchAsset(uri);
            } catch (err: unknown) {
              playerError = toError(err);
            }
          }
          let fallbackUrl: string | undefined;
          if (
            pkgName &&
            options?.referenceUrl != undefined &&
            !options.referenceUrl.startsWith("package://") &&
            options.referenceUrl.includes(pkgName)
          ) {
            // As last resort to load the package://<pkgName>/<pkgPath> URL, we resolve the package URL to
            // be relative of the base URL (which contains <pkgName> and is not a package:// URL itself).
            // Example:
            //   base URL: https://example.com/<pkgName>/urdf/robot.urdf
            //   resolved: https://example.com/<pkgName>/<pkgPath>
            fallbackUrl =
              options.referenceUrl.slice(0, options.referenceUrl.lastIndexOf(pkgName)) + pkgPath;
          }
          if (fallbackUrl != undefined) {
            try {
              return await builtinFetch(fallbackUrl, options);
            } catch (err: unknown) {
              throw playerError ?? err;
            }
          }
          throw playerError ?? new Error(i18next.t("appSettings:rosPackageNotFound", { pkgName }));
        }

        // Use a regular fetch for all other protocols
        return await builtinFetch(uri, options);
      },
      getMetadata() {
        const player = get().player;
        return player?.getMetadata?.() ?? Object.freeze([]);
      },
      getBatchIterator(topic: string, options?: BatchIteratorOptions) {
        const player = get().player;
        return player?.getBatchIterator(topic, options);
      },
      getInspectionIterator(topics: readonly string[], options?: InspectionIteratorOptions) {
        return get().player?.getInspectionIterator?.(topics, options);
      },
      async getTopicCoverage(args: TopicCoverageArgs) {
        return await get().player?.getTopicCoverage?.(args);
      },
      getLastMessages(subscriberId: string) {
        const state = get();
        const messages = new Set<MessageEvent>();
        for (const payload of state.subscriptionsById.get(subscriberId) ?? []) {
          const message = lastMessageFor(state, payload);
          if (message) {
            messages.add(message);
          }
        }
        return [...messages];
      },
      async getMessageAtTime(topic: string, time: Time, abortSignal?: AbortSignal) {
        const player = get().player;
        if (player?.getBackfillMessages == undefined) {
          return undefined;
        }
        const messages = await player.getBackfillMessages({
          topics: new Map([[topic, { topic }]]),
          time,
          abortSignal,
        });
        return messages.find((msg) => msg.topic === topic);
      },
      startPlayback: undefined,
      playUntil: undefined,
      pausePlayback: undefined,
      setPlaybackSpeed: undefined,
      seekPlayback: undefined,
      setCompareOffsets: undefined,
      exportLiveHistory: undefined,
      keepLiveClip: undefined,

      pauseFrame(name: string) {
        const condvar = new Condvar();
        promisesToWaitForRef.current.push({ name, promise: condvar.wait() });
        return () => {
          condvar.notifyAll();
        };
      },
    },
  }));
}

/**
 * The cached last message for a subscription, if it has every field that needs. A live source with a
 * rolling history can be seeked back behind its cached messages; never hand out one from after the
 * current time.
 */
function lastMessageFor(
  { lastMessageEventByTopic, public: { playerState } }: MessagePipelineInternalState,
  payload: Immutable<SubscribePayload>,
): MessageEvent | undefined {
  const cached = lastMessageEventByTopic.get(payload.topic);
  const currentTime = playerState.activeData?.currentTime;
  return cached &&
    subscriptionCovers({ topic: payload.topic, fields: cached.fields }, payload) &&
    (!currentTime || compare(cached.messageEvent.receiveTime, currentTime) <= 0)
    ? cached.messageEvent
    : undefined;
}

/** Whether `message` is the cached one again, maybe with more fields */
function isSameMessage(
  { messageEvent, fields }: CachedMessageEvent,
  message: MessageEvent,
): boolean {
  if (compare(messageEvent.receiveTime, message.receiveTime) !== 0) {
    return false;
  }
  // An edited script's output has the same time but other values
  return (
    messageEvent.message === message.message ||
    _.isEqual(
      messageEvent.message,
      fields ? _.pick(message.message as Record<string, unknown>, fields) : message.message,
    )
  );
}

/** Update subscriptions. New topics that have already emit messages previously we emit the last message on the topic to the subscriber */
function updateSubscriberAction(
  prevState: MessagePipelineInternalState,
  action: UpdateSubscriberAction,
): MessagePipelineInternalState {
  const previousSubscriptionsById = prevState.subscriptionsById;

  const subscriptionsById = new Map(previousSubscriptionsById);

  if (action.payloads.length === 0) {
    // When a subscription id has no topics we removed it from our map
    subscriptionsById.delete(action.id);
  } else {
    subscriptionsById.set(action.id, action.payloads);
  }

  const subscriberIdsByTopic = new Map<string, string[]>();

  // make a map of topics to subscriber ids
  for (const [id, subs] of subscriptionsById) {
    for (const subscription of subs) {
      const topic = subscription.topic;

      const ids = subscriberIdsByTopic.get(topic) ?? [];
      // If the id is already present in the array for the topic then we should not add it again.
      // If we add it again it will be given frame messages again when bucketing incoming messages
      // by subscriber id.
      if (!ids.includes(id)) {
        ids.push(id);
      }
      subscriberIdsByTopic.set(topic, ids);
    }
  }

  // Record any _new_ topics for this subscriber so that we can emit last messages on these topics
  const newTopicsForId = new Set<string>();

  const prevSubsForId = previousSubscriptionsById.get(action.id);
  const prevTopics = new Set(prevSubsForId?.map((sub) => sub.topic) ?? []);
  for (const { topic: newTopic } of action.payloads) {
    if (!prevTopics.has(newTopic)) {
      newTopicsForId.add(newTopic);
    }
  }

  const lastMessageEventByTopic = new Map(prevState.lastMessageEventByTopic);

  // The last message of a topic nobody subscribes to anymore stays until the next frame, so that a
  // panel that replaces another one gets it, also during playback (see updatePlayerStateAction).
  const canSeekBackfill = isRecordingSource(prevState.public.playerState.capabilities);

  const topicsOfId = new Set(action.payloads.map(({ topic }) => topic));
  let waitingForKeyframe: MessagePipelineInternalState["waitingForKeyframe"] = new Map(
    [...prevState.waitingForKeyframe].flatMap(([topic, ids]) => {
      const waiting = topicsOfId.has(topic) ? ids : ids.difference(new Set([action.id]));
      return waiting.size > 0 ? [[topic, waiting] as const] : [];
    }),
  );

  // Inject the last message on new topics for this subscriber.
  const messagesForSubscriber: MessageEvent[] = [];
  // A live player knows more than the last message, e.g. each publisher's latched transforms
  const liveState =
    newTopicsForId.size > 0 ? prevState.player?.getLiveState?.(newTopicsForId) : undefined;
  for (const payload of action.payloads) {
    const live = liveState?.filter((msg) => msg.topic === payload.topic) ?? [];
    if (live.length > 0 && newTopicsForId.delete(payload.topic)) {
      for (const msg of live) {
        messagesForSubscriber.push(msg);
      }
      continue;
    }
    const cached = newTopicsForId.has(payload.topic)
      ? lastMessageFor({ ...prevState, lastMessageEventByTopic }, payload)
      : undefined;
    if (!cached) {
      continue;
    }
    if (canSeekBackfill && prevState.quietSubscriberCount > 0 && !isPreviewFrame(cached)) {
      const ids = new Set(waitingForKeyframe.get(cached.topic)).add(action.id);
      waitingForKeyframe = new Map(waitingForKeyframe).set(cached.topic, ids);
    } else {
      messagesForSubscriber.push(cached);
    }
  }

  let newMessagesBySubscriberId;

  if (messagesForSubscriber.length > 0) {
    newMessagesBySubscriberId = new Map<string, readonly MessageEvent[]>(
      prevState.public.messageEventsBySubscriberId,
    );
    // This should update only the panel that subscribed to the new topic
    newMessagesBySubscriberId.set(action.id, messagesForSubscriber);
  }

  const subscriptions = mergeSubscriptions(Array.from(subscriptionsById.values()).flat());
  const subscriptionGeneration = prevState.subscriptionGeneration + 1;
  prevState.subscriptionsByGeneration.set(subscriptionGeneration, subscriptions);

  const newPublicState = {
    ...prevState.public,
    subscriptions,
    messageEventsBySubscriberId:
      newMessagesBySubscriberId ?? prevState.public.messageEventsBySubscriberId,
  };

  return {
    ...prevState,
    lastMessageEventByTopic,
    waitingForKeyframe,
    subscriptionsById,
    subscriptionGeneration,
    subscriberIdsByTopic,
    public: newPublicState,
  };
}
// Update with a player state.
// Put messages from the player state into messagesBySubscriberId. Any new topic subscribers, receive
// the last message on a topic.
function updatePlayerStateAction(
  prevState: MessagePipelineInternalState,
  action: UpdatePlayerStateAction,
): MessagePipelineInternalState {
  const messages = action.playerState.activeData?.messages;

  const seenTopics = new Set<string>();

  // We need a new set of message arrays for each subscriber since downstream users rely
  // on object instance reference checks to determine if there are new messages
  const messagesBySubscriberId = new Map<string, MessageEvent[]>();

  const subscriberIdsByTopic = prevState.subscriberIdsByTopic;

  const lastMessageEventByTopic = prevState.lastMessageEventByTopic;

  const previousData = prevState.public.playerState.activeData;
  const nextData = action.playerState.activeData;
  // Without a subscriber, a cached message is valid only until the position changes. A live source
  // has no seek-backfill and never re-sends a latched message (e.g. /tf_static), so there the cached
  // message is the only way a panel that subscribes later can get it.
  const hasMoved =
    previousData != undefined &&
    nextData != undefined &&
    (nextData.isPlaying ||
      nextData.lastSeekTime !== previousData.lastSeekTime ||
      compare(nextData.currentTime, previousData.currentTime) !== 0);
  if (hasMoved && isRecordingSource(action.playerState.capabilities)) {
    for (const topic of lastMessageEventByTopic.keys()) {
      if (!subscriberIdsByTopic.has(topic)) {
        lastMessageEventByTopic.delete(topic);
      }
    }
  }

  // Players apply subscriptions asynchronously: a frame can be loaded for older subscriptions.
  const generation = nextData?.subscriptionGeneration;
  const byGeneration = prevState.subscriptionsByGeneration;
  const loadedFor =
    (generation != undefined ? byGeneration.get(generation) : undefined) ??
    prevState.public.subscriptions;
  const stale = loadedFor !== prevState.public.subscriptions;
  // Later frames are not loaded for older generations.
  for (const older of byGeneration.keys()) {
    if (older >= (generation ?? prevState.subscriptionGeneration)) {
      break;
    }
    byGeneration.delete(older);
  }

  let waitingForKeyframe = prevState.waitingForKeyframe;

  // Put messages into per-subscriber queues
  if (messages && messages !== prevState.public.playerState.activeData?.messages) {
    // Playback messages follow the non-preload subscriptions, sliced to their fields.
    const fieldsByTopic = new Map(
      loadedFor.filter((sub) => sub.preloadType !== "full").map((sub) => [sub.topic, sub.fields]),
    );
    const coveredFor = (subs: Immutable<SubscribePayload[]> | undefined, topic: string) =>
      subs?.some((sub) => subscriptionCovers({ topic, fields: fieldsByTopic.get(topic) }, sub)) ??
      false;
    // A frame of a paused player at the same position holds the last messages of topics or fields
    // subscribed to since, or ones sent again (see SetSubscriptionsOptions.resend). Only panels that
    // don't have them yet get them: others would draw or count the same message again.
    const isSamePosition = previousData != undefined && nextData != undefined && !hasMoved;
    const alreadySent = new Map<string, CachedMessageEvent>();
    if (isSamePosition) {
      // A video's frames since its last keyframe come together: the last one tells
      for (const [topic, message] of new Map(messages.map((msg) => [msg.topic, msg]))) {
        const cached = lastMessageEventByTopic.get(topic);
        if (cached && isSameMessage(cached, message)) {
          alreadySent.set(topic, cached);
        }
      }
    }
    const hasAlready = (id: string, topic: string) => {
      const sent = alreadySent.get(topic);
      return (
        sent != undefined &&
        prevState.waitingForKeyframe.get(topic)?.has(id) !== true &&
        (prevState.subscriptionsById
          .get(id)
          ?.every(
            (sub) => sub.topic !== topic || subscriptionCovers({ topic, fields: sent.fields }, sub),
          ) ??
          false)
      );
    };
    for (const messageEvent of messages) {
      const { topic } = messageEvent;
      const fields = fieldsByTopic.get(topic);
      const sent = alreadySent.get(topic);
      if (!sent || subscriptionCovers({ topic, fields }, { topic, fields: sent.fields })) {
        // Save the last message on every topic to send the last message
        // to newly subscribed panels.
        lastMessageEventByTopic.set(topic, { messageEvent, fields });
      }

      seenTopics.add(messageEvent.topic);
      const ids = subscriberIdsByTopic.get(messageEvent.topic);
      if (!ids) {
        continue;
      }

      for (const id of ids) {
        // A message sliced for older subscriptions only goes to panels it has every field for.
        if (stale && !coveredFor(prevState.subscriptionsById.get(id), messageEvent.topic)) {
          continue;
        }
        if (hasAlready(id, topic)) {
          continue;
        }
        const subscriberMessageEvents = messagesBySubscriberId.get(id);
        if (!subscriberMessageEvents) {
          messagesBySubscriberId.set(id, [messageEvent]);
        } else {
          subscriberMessageEvents.push(messageEvent);
        }
      }
    }
  }

  if (waitingForKeyframe.size > 0) {
    if (nextData?.isPlaying === true || previousData?.lastSeekTime !== nextData?.lastSeekTime) {
      // A seek brings the frames, and playback its next keyframe
      waitingForKeyframe = new Map();
    } else if (!hasMoved) {
      // They got the frames now. A move while paused is the last tick, which ended after the pause:
      // the frames still come.
      waitingForKeyframe = new Map(
        [...waitingForKeyframe].filter(([topic]) => !seenTopics.has(topic)),
      );
    }
  }

  const newPublicState = {
    ...prevState.public,
    playerState: action.playerState,
    // An empty frame after an empty frame keeps the same Map, so selectors see no change.
    messageEventsBySubscriberId:
      messagesBySubscriberId.size === 0 && prevState.public.messageEventsBySubscriberId.size === 0
        ? prevState.public.messageEventsBySubscriberId
        : messagesBySubscriberId,
  };
  const topics = action.playerState.activeData?.topics;
  if (topics !== prevState.public.playerState.activeData?.topics) {
    newPublicState.sortedTopics = topics
      ? [...topics].sort((a, b) => a.name.localeCompare(b.name))
      : [];
  }
  const services = action.playerState.activeData?.services;
  if (services !== prevState.public.playerState.activeData?.services) {
    newPublicState.sortedServices = services
      ? [...services.keys()].sort((a, b) => a.localeCompare(b))
      : [];
  }
  if (
    action.playerState.activeData?.datatypes !== prevState.public.playerState.activeData?.datatypes
  ) {
    newPublicState.datatypes = action.playerState.activeData?.datatypes ?? new Map();
  }

  const capabilities = action.playerState.capabilities;
  const player = prevState.player;
  if (player && !shallow(capabilities, prevState.lastCapabilities)) {
    newPublicState.startPlayback = capabilities.includes(PLAYER_CAPABILITIES.playbackControl)
      ? player.startPlayback?.bind(player)
      : undefined;
    newPublicState.playUntil = capabilities.includes(PLAYER_CAPABILITIES.playbackControl)
      ? player.playUntil?.bind(player)
      : undefined;
    newPublicState.pausePlayback = capabilities.includes(PLAYER_CAPABILITIES.playbackControl)
      ? player.pausePlayback?.bind(player)
      : undefined;
    newPublicState.setPlaybackSpeed = capabilities.includes(PLAYER_CAPABILITIES.setSpeed)
      ? player.setPlaybackSpeed?.bind(player)
      : undefined;
    newPublicState.seekPlayback = capabilities.includes(PLAYER_CAPABILITIES.playbackControl)
      ? player.seekPlayback?.bind(player)
      : undefined;
    newPublicState.setCompareOffsets = player.setCompareOffsets?.bind(player);
    newPublicState.exportLiveHistory = capabilities.includes(PLAYER_CAPABILITIES.liveHistory)
      ? player.exportLiveHistory?.bind(player)
      : undefined;
    newPublicState.keepLiveClip = capabilities.includes(PLAYER_CAPABILITIES.liveHistory)
      ? player.keepLiveClip?.bind(player)
      : undefined;
  }

  return {
    ...prevState,
    renderDone: action.renderDone,
    waitingForKeyframe,
    public: newPublicState,
    lastCapabilities: capabilities,
    lastMessageEventByTopic,
  };
}

export function reducer(
  prevState: MessagePipelineInternalState,
  action: MessagePipelineStateAction,
): MessagePipelineInternalState {
  switch (action.type) {
    case "update-player-state":
      return updatePlayerStateAction(prevState, action);
    case "update-subscriber":
      return updateSubscriberAction(prevState, action);

    case "set-publishers": {
      const newPublishersById = {
        ...prevState.publishersById,
        [action.id]: action.payloads,
      };

      return {
        ...prevState,
        publishersById: newPublishersById,
        allPublishers: Object.values(newPublishersById).flat(),
      };
    }
  }
}

async function builtinFetch(url: string, opts?: { signal?: AbortSignal; denyAppOrigin?: boolean }) {
  const checkOrigin = (address: string) => {
    if (
      opts?.denyAppOrigin === true &&
      new URL(address, window.location.href).origin === window.location.origin
    ) {
      // The app's own files and what its login protects are not the extension's to read
      throw new Error(`Extensions can't fetch from the app: ${url}`);
    }
  };
  checkOrigin(url);
  const response = await proxiedFetch(url, opts);
  // Where redirects led to; empty for a response that didn't come straight from fetch()
  if (response.url) {
    checkOrigin(response.url);
  }
  if (!response.ok) {
    const errMsg = response.statusText;
    throw new Error(`Error ${response.status}${errMsg ? ` (${errMsg})` : ``}`);
  }
  return {
    uri: url,
    data: new Uint8Array(await response.arrayBuffer()),
    mediaType: response.headers.get("content-type") ?? undefined,
  };
}
