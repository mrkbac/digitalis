// SPDX-License-Identifier: MPL-2.0

import { Time, add, subtract, toSec } from "@foxglove/rostime";
import * as _ from "lodash-es";
import { useEffect, useMemo, useState } from "react";

import { filterMap } from "@digitalis/den/collection";
import { useLatest } from "@digitalis/hooks";
import Logger from "@digitalis/log";
import { parseMessagePath } from "@digitalis/message-path";
import { PathSampleColumns } from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";
import { useCachedGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import {
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import { selectSetSubscriptions } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";
import { MAX_SAMPLES_PER_PATH } from "@digitalis/suite-base/panels/StateTransitions/constants";
import { subscribePayloadFromMessagePath } from "@digitalis/suite-base/players/subscribePayloadFromMessagePath";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";

import type { StateSamples } from "./types";

const log = Logger.getLogger(__filename);

const READ_INTERVAL_MS = 1000;
/** Reads take at most this share of the time: a script output runs its script over the messages */
const MAX_READ_SHARE = 0.1;
/** Messages this much newer than the end shown: the server's clock went back, as in a restart */
const RESTART_SEC = 5;

/**
 * The values of `paths` over a live session's history. New messages are read from the history once
 * a second instead of from the live frames: those stop while the user looks at an earlier moment.
 */
export function useLiveStateSamples(paths: readonly string[]): StateSamples | undefined {
  const getPipeline = useMessagePipelineGetter();
  const setSubscriptions = useMessagePipeline(selectSetSubscriptions);
  const decodeRef = useLatest(useCachedGetMessagePathDataItems(paths));
  const { globalVariables } = useGlobalVariables();
  // Values read with other variables would mix two filters
  const variables = paths.some((path) => path.includes("$")) ? globalVariables : undefined;

  const [subscriberId] = useState(() => randomUUID());
  // The server only sends topics someone subscribes to: the panel may be hidden or closed
  useEffect(() => {
    setSubscriptions(
      subscriberId,
      filterMap(paths, (path) => {
        const payload = subscribePayloadFromMessagePath(path);
        // For series placed by header stamp
        return payload?.fields ? { ...payload, fields: [...payload.fields, "header"] } : payload;
      }),
    );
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
    const abort = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let byPath: Record<string, PathSampleColumns> = {};
    let readUpTo = new Map<string, Time>();

    const readTopic = async (topic: string, start: Time) => {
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
        for (const path of pathsByTopic[topic] ?? []) {
          const items = decodeRef.current(path, msgEvent);
          if (items) {
            byPath[path]?.pushMessage(msgEvent, items);
          }
        }
        readUpTo.set(topic, add(msgEvent.receiveTime, { sec: 0, nsec: 1 }));
      }
    };

    const read = async () => {
      const startedAt = performance.now();
      const activeData = getPipeline().playerState.activeData;
      if (activeData) {
        const { startTime, endTime } = activeData;
        const hasRestarted = [...readUpTo.values()].some(
          (time) => toSec(subtract(time, endTime)) > RESTART_SEC,
        );
        if (hasRestarted || _.isEmpty(byPath)) {
          readUpTo = new Map();
          byPath = Object.fromEntries(
            paths.map((path) => {
              const columns = new PathSampleColumns(MAX_SAMPLES_PER_PATH);
              columns.trackChanges();
              return [path, columns];
            }),
          );
        }
        for (const topic of Object.keys(pathsByTopic)) {
          await readTopic(topic, startTime);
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
  }, [decodeRef, getPipeline, paths, pathsByTopic, variables]);

  return samples;
}
