// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { compare } from "@foxglove/rostime";
import { useCallback, useMemo, useRef, useState } from "react";

import { filterMap } from "@digitalis/den/collection";
import { useLatest, useShallowMemo } from "@digitalis/hooks";
import { parseMessagePath } from "@digitalis/message-path";
import type { Immutable, Time } from "@digitalis/suite";
import { useMessageReducer } from "@digitalis/suite-base/PanelAPI/useMessageReducer";
import {
  fillInGlobalVariablesInPath,
  useCachedGetMessagePathDataItems,
} from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import { useMessagePipelineGetter } from "@digitalis/suite-base/components/MessagePipeline";
import useGlobalVariables, {
  GlobalVariables,
} from "@digitalis/suite-base/hooks/useGlobalVariables";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { LiveReplayFilter } from "@digitalis/suite-base/players/liveHistory/LiveReplayFilter";
import {
  subscribePayloadFromMessagePath,
  topicArgSubscribePayloads,
} from "@digitalis/suite-base/players/subscribePayloadFromMessagePath";
import { MessageEvent } from "@digitalis/suite-base/players/types";

import { PathSampleColumns } from "./PathSampleColumns";
import { TopicArgIndex } from "./TopicArgIndex";

/** The path with its `$variables` filled in: changes only when a variable the path uses does */
function variablesKeyOf(path: string, variables: GlobalVariables): string {
  const parsed = path.includes("$") ? parseMessagePath(path) : undefined;
  return parsed
    ? (JSON.stringify(fillInGlobalVariablesInPath(parsed, variables), (_key, value: unknown) =>
        typeof value === "bigint" ? value.toString() : value,
      ) ?? "")
    : "";
}

/** What a path has kept so far, to tell what a live source sends again after a seek */
type KeptPath = {
  /** The path's `$variables` when it started */
  variablesKey: string;
  /** Where the source was when the path started to listen; undefined: before it had a time */
  since: Immutable<Time> | undefined;
  /**
   * The source's end at that time. If the source was scrolled back then, it has sent what came until
   * here already: the path only gets it by playing on from `since`, not by going back to live.
   */
  sentUntil: Immutable<Time> | undefined;
  replayFilter: LiveReplayFilter;
};

export type PathSampleHistoryByPath = Readonly<Record<string, PathSampleColumns>>;

/**
 * Decoded values of `paths`, at most `maxSamples` per path (thinned evenly beyond that, see
 * PathSampleColumns). Each message is decoded once when it arrives and then dropped.
 *
 * The columns are appended in place; the returned record is a new object whenever any path got a
 * sample. After a seek the history starts over, except on a live source that can be scrolled back:
 * it sends its history once more from there on, and what is kept already stays. A path that started
 * later than that place starts over there too, to get what came before.
 */
export function usePathSampleHistory(
  paths: readonly string[],
  /** Required and finite: samples kept per path. */
  maxSamples: number,
  /** Paths whose exact value changes are kept apart once thinned (see trackChanges). */
  changesPaths: readonly string[] = [],
  /** Paths whose every match is kept when they match several values (see keepItems). */
  itemsPaths: readonly string[] = [],
): PathSampleHistoryByPath {
  const changesPathsRef = useLatest(changesPaths);
  const itemsPathsRef = useLatest(itemsPaths);
  const memoizedPaths = useShallowMemo(paths);
  const subscribeTopics = useMemo(
    () => [
      ...filterMap(memoizedPaths, (path) => {
        const payload = subscribePayloadFromMessagePath(path);
        // A field-projected message must keep its header for `headerStamp`.
        return payload?.fields ? { ...payload, fields: [...payload.fields, "header"] } : payload;
      }),
      ...memoizedPaths.flatMap((path) => topicArgSubscribePayloads(parseMessagePath(path))),
    ],
    [memoizedPaths],
  );
  // One index for the hook's life: unchanged series keep the argument values they read
  const [topicArgs] = useState(() => new TopicArgIndex());
  useMemo(() => {
    topicArgs.setPaths(memoizedPaths.map((path) => parseMessagePath(path)));
  }, [memoizedPaths, topicArgs]);
  const topicByPath = useMemo(
    () =>
      new Map(
        filterMap(memoizedPaths, (path) => {
          const topic = parseMessagePath(path)?.topicName;
          return topic != undefined ? ([path, topic] as const) : undefined;
        }),
      ),
    [memoizedPaths],
  );

  // The resolver changes identity whenever topics or datatypes do, which on live sources happens
  // when any topic appears. New messages use the latest one; the history is kept.
  const decodeRef = useLatest(useCachedGetMessagePathDataItems(memoizedPaths));

  // A path using `$variables` resolves differently once one of its variables changes; its old
  // samples would mix two filters, so it starts over. Other paths keep their history.
  const { globalVariables } = useGlobalVariables();
  const keptRef = useRef(new Map<string, KeptPath>());
  /** Where the source was last */
  const reachedRef = useRef<Immutable<Time>>(undefined);

  const getPipeline = useMessagePipelineGetter();
  const latestRef = useRef<Record<string, PathSampleColumns>>(undefined);

  const restore = useCallback(
    (reduced?: Record<string, PathSampleColumns>) => {
      const { activeData, capabilities } = getPipeline().playerState;
      const reached = reachedRef.current;
      reachedRef.current = activeData?.currentTime;
      /** Whether a path's samples stay after a seek: only without a gap between them */
      const staysAfterSeek = ({ since, sentUntil, replayFilter }: KeptPath) => {
        if (!activeData || !capabilities.includes(PLAYER_CAPABILITIES.liveHistory)) {
          return false;
        }
        const { currentTime, endTime } = activeData;
        const startsBefore = since != undefined && compare(currentTime, since) < 0;
        const skipsSome =
          reached != undefined &&
          sentUntil != undefined &&
          compare(reached, sentUntil) < 0 &&
          compare(currentTime, reached) > 0;
        return !startsBefore && !skipsSome && replayFilter.seek(endTime);
      };
      const next: Record<string, PathSampleColumns> = {};
      const nextKept = new Map<string, KeptPath>();
      for (const path of topicByPath.keys()) {
        const variablesKey = variablesKeyOf(path, globalVariables);
        const kept = keptRef.current.get(path);
        const buffer = (reduced ?? latestRef.current)?.[path];
        if (
          kept?.variablesKey === variablesKey &&
          buffer &&
          // Without `reduced` it is a seek (or the start, with nothing to keep)
          (reduced != undefined || staysAfterSeek(kept))
        ) {
          next[path] = buffer;
          nextKept.set(path, kept);
        } else {
          next[path] = new PathSampleColumns(maxSamples);
          nextKept.set(path, {
            variablesKey,
            since: activeData?.currentTime,
            sentUntil: activeData?.endTime,
            replayFilter: new LiveReplayFilter(),
          });
        }
      }
      keptRef.current = nextKept;
      latestRef.current = next;
      return next;
    },
    [getPipeline, globalVariables, maxSamples, topicByPath],
  );

  const addMessages = useCallback(
    (prev: Record<string, PathSampleColumns>, messages: readonly MessageEvent[]) => {
      reachedRef.current = getPipeline().playerState.activeData?.currentTime;
      topicArgs.addFrame(messages);
      let changed = false;
      for (const [path, topic] of topicByPath) {
        const buffer = prev[path];
        if (!buffer) {
          continue;
        }
        if (changesPathsRef.current.includes(path)) {
          buffer.trackChanges();
        }
        if (itemsPathsRef.current.includes(path)) {
          buffer.keepItems();
        }
        const ofTopic = messages.filter((message) => message.topic === topic);
        for (const message of keptRef.current.get(path)?.replayFilter.takeNew(ofTopic) ?? ofTopic) {
          const queriedData = decodeRef.current(path, message, topicArgs);
          if (queriedData) {
            buffer.pushMessage(message, queriedData);
            changed = true;
          }
        }
      }
      return changed ? { ...prev } : prev;
    },
    [changesPathsRef, decodeRef, getPipeline, itemsPathsRef, topicArgs, topicByPath],
  );

  return useMessageReducer({ topics: subscribeTopics, restore, addMessages });
}
