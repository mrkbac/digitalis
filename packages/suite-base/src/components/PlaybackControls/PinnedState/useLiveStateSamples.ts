// SPDX-License-Identifier: MPL-2.0

import { Time, add, subtract, toSec } from "@foxglove/rostime";
import * as _ from "lodash-es";
import { useEffect, useMemo, useState } from "react";

import { filterMap } from "@digitalis/den/collection";
import { useLatest } from "@digitalis/hooks";
import Logger from "@digitalis/log";
import { parseMessagePath } from "@digitalis/message-path";
import { PathSampleColumns } from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";
import { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";
import { useCachedGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import {
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import { selectSetSubscriptions } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";
import { MAX_SAMPLES_PER_PATH } from "@digitalis/suite-base/panels/StateTransitions/constants";
import {
  subscribePayloadFromMessagePath,
  topicArgSubscribePayloads,
} from "@digitalis/suite-base/players/subscribePayloadFromMessagePath";
import { MessageEvent, SubscribePayload } from "@digitalis/suite-base/players/types";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";

import type { StateSamples } from "./types";

const log = Logger.getLogger(__filename);

const READ_INTERVAL_MS = 1000;
/** Reads take at most this share of the time: a script output runs its script over the messages */
const MAX_READ_SHARE = 0.1;
/** Messages this much newer than the end shown: the server's clock went back, as in a restart */
const RESTART_SEC = 5;
const NO_PATHS: readonly string[] = [];

/**
 * The values of `paths` over a live session's history. New messages are read from the history once
 * a second instead of from the live frames: those stop while the user looks at an earlier moment.
 */
export function useLiveStateSamples(
  paths: readonly string[],
  /** Paths whose every match is kept when they match several values (see keepItems) */
  itemsPaths: readonly string[] = NO_PATHS,
): StateSamples | undefined {
  const getPipeline = useMessagePipelineGetter();
  const setSubscriptions = useMessagePipeline(selectSetSubscriptions);
  const decodeRef = useLatest(useCachedGetMessagePathDataItems(paths));
  const { globalVariables } = useGlobalVariables();
  // Values read with other variables would mix two filters
  const variables = paths.some((path) => path.includes("$")) ? globalVariables : undefined;

  const [subscriberId] = useState(() => randomUUID());
  // The server only sends topics someone subscribes to: the panel may be hidden or closed
  useEffect(() => {
    setSubscriptions(subscriberId, [
      ...filterMap(paths, (path): SubscribePayload | undefined => {
        const payload = subscribePayloadFromMessagePath(path);
        // For series placed by header stamp
        return payload?.fields ? { ...payload, fields: [...payload.fields, "header"] } : payload;
      }),
      ...paths.flatMap((path) => topicArgSubscribePayloads(parseMessagePath(path))),
    ]);
    return () => {
      setSubscriptions(subscriberId, []);
    };
  }, [paths, setSubscriptions, subscriberId]);

  const pathsByTopic = useMemo(
    () => _.groupBy(paths, (path) => parseMessagePath(path)?.topicName ?? ""),
    [paths],
  );

  const [samples, setSamples] = useState<StateSamples>();
  useEffect(() => {
    if (paths.length === 0) {
      setSamples(undefined);
      return;
    }
    const abort = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let byPath: Record<string, PathSampleColumns> = {};
    let readUpTo = new Map<string, Time>();
    // Fields of other topics that a path takes as arguments
    const parsedPaths = paths.map((path) => parseMessagePath(path));
    let topicArgs = TopicArgIndex.forPaths(parsedPaths);

    const createColumns = (path: string) => {
      const columns = new PathSampleColumns(MAX_SAMPLES_PER_PATH);
      columns.trackChanges();
      if (itemsPaths.includes(path)) {
        columns.keepItems();
      }
      return columns;
    };

    const readTopic = async (
      topic: string,
      start: Time,
      onMessage: (message: MessageEvent) => void,
    ) => {
      const iterator = getPipeline().getBatchIterator(topic, {
        start: readUpTo.get(topic) ?? start,
        liveHistory: true,
        includeUndelivered: true,
      });
      for await (const result of iterator ?? []) {
        if (abort.signal.aborted) {
          return;
        }
        if (result.type !== "message-event") {
          continue;
        }
        const { msgEvent } = result;
        onMessage(msgEvent);
        readUpTo.set(topic, add(msgEvent.receiveTime, { sec: 0, nsec: 1 }));
      }
    };

    const read = async () => {
      const startedAt = performance.now();
      const activeData = getPipeline().playerState.activeData;
      if (activeData) {
        const { startTime, endTime, topicStats } = activeData;
        const hasRestarted = [...readUpTo.values()].some(
          (time) => toSec(subtract(time, endTime)) > RESTART_SEC,
        );
        if (hasRestarted || _.isEmpty(byPath)) {
          readUpTo = new Map();
          byPath = Object.fromEntries(paths.map((path) => [path, createColumns(path)]));
          topicArgs = TopicArgIndex.forPaths(parsedPaths);
        }
        const args = topicArgs;
        // Before the messages they are paired with
        for (const topic of args.topics()) {
          await readTopic(topic, startTime, (message) => {
            args.add([message]);
          });
        }
        for (const [topic, topicPaths] of Object.entries(pathsByTopic)) {
          const columns = { ...byPath };
          // The output of a script or converter, which the server doesn't count. A script can
          // depend on what it saw before, so it runs over the whole history each time.
          if (!topicStats.has(topic)) {
            readUpTo.delete(topic);
            for (const path of topicPaths) {
              columns[path] = createColumns(path);
            }
          }
          await readTopic(topic, startTime, (message) => {
            for (const path of topicPaths) {
              const items = decodeRef.current(path, message, args);
              if (items) {
                columns[path]?.pushMessage(message, items);
              }
            }
          });
          byPath = columns;
        }
        if (abort.signal.aborted) {
          return;
        }
        const now = getPipeline().playerState.activeData ?? activeData;
        setSamples({ byPath: { ...byPath }, start: now.startTime, end: now.endTime });
      }
      timeout = setTimeout(
        run,
        Math.max(READ_INTERVAL_MS, (performance.now() - startedAt) / MAX_READ_SHARE),
      );
    };
    const run = () => {
      read().catch((error: unknown) => {
        log.error("Could not read states for the playback bar", error);
        timeout = setTimeout(run, READ_INTERVAL_MS);
      });
    };
    run();
    return () => {
      abort.abort();
      clearTimeout(timeout);
    };
  }, [decodeRef, getPipeline, itemsPaths, paths, pathsByTopic, variables]);

  return samples;
}
