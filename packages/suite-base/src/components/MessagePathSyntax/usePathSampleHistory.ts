// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useCallback, useMemo, useRef, useState } from "react";

import { filterMap } from "@digitalis/den/collection";
import { useLatest, useShallowMemo } from "@digitalis/hooks";
import { parseMessagePath } from "@digitalis/message-path";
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

export type PathSampleHistoryByPath = Readonly<Record<string, PathSampleColumns>>;

/**
 * Decoded values of `paths`, at most `maxSamples` per path (thinned evenly beyond that, see
 * PathSampleColumns). Each message is decoded once when it arrives and then dropped.
 *
 * The columns are appended in place; the returned record is a new object whenever any path got a
 * sample. After a seek the history starts over, except on a live source that can be scrolled back:
 * it sends its history only once more from there on, so what is kept stays.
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
  const bufferKeysRef = useRef(new Map<string, string>());

  const getPipeline = useMessagePipelineGetter();
  const [replayFilter] = useState(() => new LiveReplayFilter());
  const latestRef = useRef<Record<string, PathSampleColumns>>(undefined);

  const restore = useCallback(
    (reduced?: Record<string, PathSampleColumns>) => {
      let prev = reduced;
      if (!prev) {
        // A seek (or the start, with nothing to keep)
        const { activeData, capabilities } = getPipeline().playerState;
        const isKept =
          activeData != undefined &&
          capabilities.includes(PLAYER_CAPABILITIES.liveHistory) &&
          replayFilter.seek(activeData.endTime);
        prev = isKept ? latestRef.current : undefined;
      }
      const next: Record<string, PathSampleColumns> = {};
      const keys = bufferKeysRef.current;
      for (const path of topicByPath.keys()) {
        const key = variablesKeyOf(path, globalVariables);
        const prevBuffer = keys.get(path) === key ? prev?.[path] : undefined;
        keys.set(path, key);
        next[path] = prevBuffer ?? new PathSampleColumns(maxSamples);
      }
      latestRef.current = next;
      return next;
    },
    [getPipeline, globalVariables, maxSamples, replayFilter, topicByPath],
  );

  const addMessages = useCallback(
    (prev: Record<string, PathSampleColumns>, received: readonly MessageEvent[]) => {
      const messages = replayFilter.takeNew(received);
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
        for (const message of messages) {
          if (message.topic !== topic) {
            continue;
          }
          const queriedData = decodeRef.current(path, message, topicArgs);
          if (queriedData) {
            buffer.pushMessage(message, queriedData);
            changed = true;
          }
        }
      }
      return changed ? { ...prev } : prev;
    },
    [changesPathsRef, decodeRef, itemsPathsRef, replayFilter, topicArgs, topicByPath],
  );

  return useMessageReducer({ topics: subscribeTopics, restore, addMessages });
}
