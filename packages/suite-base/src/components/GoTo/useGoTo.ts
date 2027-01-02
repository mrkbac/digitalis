// SPDX-License-Identifier: MPL-2.0

import { type Time, compare, fromNanoSec, toSec } from "@foxglove/rostime";
import { useCallback, useEffect, useRef, useState } from "react";

import { useLatest } from "@digitalis/hooks";
import { isConstantPath, messagePathSyntaxError, parseMessagePath } from "@digitalis/message-path";
import {
  clampTimeToCut,
  useTrimStoreApi,
} from "@digitalis/suite-base/components/ExportRecordingDialog/trimStore";
import { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";
import {
  fillInGlobalVariablesInPath,
  useCachedGetMessagePathDataItems,
} from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import {
  type MessagePipelineContext,
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectHasLiveHistory,
  selectSetSubscriptions,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { useMessageStep } from "@digitalis/suite-base/components/PlaybackControls/useMessageStep";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks";
import { usePathVariables } from "@digitalis/suite-base/hooks/usePathVariables";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { stampedSubscribePayloads } from "@digitalis/suite-base/players/subscribePayloadFromMessagePath";
import type { MessageEvent } from "@digitalis/suite-base/players/types";
import { usePostBroadcast } from "@digitalis/suite-base/util/broadcast/useBroadcast";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { toError } from "@digitalis/suite-base/util/toError";

import type { GoToProps } from "./GoToHost";
import { createMatcher } from "./createMatcher";
import { type MatchResult, findMatch, readInSlices } from "./findMatch";
import { looksLikeTime, parseGoToTime } from "./parseGoToTime";

/** Shorter searches show only their result */
const SHOW_PROGRESS_AFTER_MS = 200;
const PROGRESS_INTERVAL_MS = 100;

export type GoToStatus =
  | { type: "idle" }
  | { type: "searching"; percent: number | undefined }
  | { type: "found"; time: Time }
  | { type: "went"; time: Time }
  | { type: "none"; direction: "forward" | "backward"; staysTrue: boolean }
  | {
      type: "problem";
      problem: "noTime" | "outside" | "noTopic" | "unknownTopic" | "unreadable" | "notRecorded";
      topic?: string;
    }
  | { type: "error"; message: string };

const IDLE: GoToStatus = { type: "idle" };

/** Goes to the time in `text`, or to the next or previous message where its path matches. */
export function useGoTo(
  text: string,
  { play, pause, seek }: GoToProps,
): {
  status: GoToStatus;
  isTime: boolean;
  go: (direction: "forward" | "backward") => void;
  /** Ends the search, if there is one */
  stop: () => boolean;
} {
  const path = text.trim();
  const isTime = looksLikeTime(path);
  const [status, setStatus] = useState<GoToStatus>(IDLE);
  const getPipeline = useMessagePipelineGetter();
  const trim = useTrimStoreApi();
  const postBroadcast = usePostBroadcast();
  const { timeZone } = useAppTimeFormat();
  const step = useMessageStep({ play, pause, seek });
  const getItems = useLatest(useCachedGetMessagePathDataItems([path]));
  const variables = useLatest(usePathVariables([path]));

  const isLive = useMessagePipeline(selectHasLiveHistory);
  const setSubscriptions = useMessagePipeline(selectSetSubscriptions);
  const [subscriberId] = useState(() => randomUUID());
  const [livePath, setLivePath] = useState<string>();
  // A server only sends the topics that someone subscribes to
  useEffect(() => {
    if (!isLive || livePath == undefined) {
      return;
    }
    setSubscriptions(subscriberId, stampedSubscribePayloads([livePath]));
    return () => {
      setSubscriptions(subscriberId, []);
    };
  }, [isLive, livePath, setSubscriptions, subscriberId]);

  // Of all presses so far, those that wait for their turn too
  const presses = useRef(new AbortController());
  const running = useRef<"forward" | "backward">(undefined);
  const stop = useCallback(() => {
    const wasRunning = running.current != undefined;
    running.current = undefined;
    presses.current.abort();
    presses.current = new AbortController();
    return wasRunning;
  }, []);
  useEffect(() => {
    setStatus(IDLE);
    // Of another text, or when the box closes
    return () => {
      stop();
    };
  }, [path, stop]);

  const goToTime = () => {
    const { activeData } = getPipeline().playerState;
    if (!activeData) {
      return;
    }
    const { startTime: start, endTime: end, currentTime: current } = activeData;
    const time = parseGoToTime(path, { start, end, current }, timeZone);
    if (!time) {
      setStatus({ type: "problem", problem: "noTime" });
      return;
    }
    if (compare(time, start) < 0 || compare(time, end) > 0) {
      setStatus({ type: "problem", problem: "outside" });
      return;
    }
    const target = clampTimeToCut(time, trim.getState());
    seek(target);
    postBroadcast({ type: "seek", time: target });
    setStatus({ type: "went", time: target });
  };

  const find = async (
    direction: "forward" | "backward",
    from: Time,
    signal: AbortSignal,
    onPercent: (percent: number) => void,
  ): Promise<MatchResult | undefined> => {
    const { playerState, getBatchIterator } = getPipeline();
    const { activeData, capabilities } = playerState;
    const parsed = parseMessagePath(path);
    if (!activeData || !parsed) {
      return undefined;
    }
    const filledIn = fillInGlobalVariablesInPath(parsed, variables.current);
    const cut = trim.getState();
    const cutStart = cut.start != undefined ? fromNanoSec(cut.start) : activeData.startTime;
    const end = cut.end != undefined ? fromNanoSec(cut.end) : activeData.endTime;
    const live = capabilities.includes(PLAYER_CAPABILITIES.liveHistory)
      ? { liveHistory: true, includeUndelivered: true }
      : undefined;
    const read = (topic: string, range: { start: Time; end: Time }) => {
      // Reads go by the names in the recording, not by an extension's alias
      const recorded =
        activeData.topics.find(({ name }) => name === topic)?.aliasedFromName ?? topic;
      const iterator = getBatchIterator(recorded, { ...range, ...live });
      if (!iterator) {
        throw new UnreadableError();
      }
      return messagesOf(iterator, topic);
    };

    // Fields of other topics, which each message is paired with
    const topicArgs = TopicArgIndex.forPaths([filledIn]);
    const argsRange = {
      start: activeData.startTime,
      end: direction === "forward" ? end : from,
    };
    for (const topic of topicArgs.topics()) {
      for await (const message of readInSlices(read(topic, argsRange), signal)) {
        topicArgs.add([message]);
      }
    }
    if (signal.aborted) {
      return undefined;
    }

    // ponytail: derivative() needs only the message before, but integral() and unwrap() need all
    const needsHistory = parsed.modifier != undefined;
    const start = needsHistory ? activeData.startTime : cutStart;
    const origin = needsHistory ? start : from;
    const total = direction === "forward" ? toSec(end) - toSec(origin) : toSec(from) - toSec(start);
    const result = await findMatch({
      read: (range) => read(parsed.topicName, range),
      createMatcher: () =>
        createMatcher(filledIn, (message) => getItems.current(path, message, topicArgs)),
      needsHistory,
      from,
      direction,
      start,
      end,
      signal,
      onProgress: (time) => {
        const done = Math.abs(toSec(time) - toSec(origin)) / total;
        onPercent(Math.min(99, Math.floor(done * 100)));
      },
    });
    return result.time && compare(result.time, cutStart) < 0 ? { time: undefined } : result;
  };

  const goToMatch = (direction: "forward" | "backward") => {
    const error = messagePathSyntaxError(path);
    const parsed = parseMessagePath(path);
    if (error || !parsed) {
      setStatus({ type: "error", message: error?.message ?? "" });
      return;
    }
    const { activeData, capabilities } = getPipeline().playerState;
    if (isConstantPath(parsed)) {
      setStatus({ type: "problem", problem: "noTopic" });
      return;
    }
    if (activeData?.topics.some(({ name }) => name === parsed.topicName) !== true) {
      setStatus({ type: "problem", problem: "unknownTopic", topic: parsed.topicName });
      return;
    }
    // The history of a live connection has only what was subscribed to
    const isNewLiveTopic =
      isLive && !getPipeline().subscriptions.some(({ topic }) => topic === parsed.topicName);
    setLivePath(path);
    if (running.current != undefined && running.current !== direction) {
      stop();
    }
    const { signal: canceled } = presses.current;
    const isCanceled = () => canceled.aborted;
    const show = (next: GoToStatus) => {
      if (!isCanceled()) {
        setStatus(next);
      }
    };
    if (
      direction === "forward" &&
      activeData.isPlaying &&
      capabilities.includes(PLAYER_CAPABILITIES.liveHistory) &&
      compare(activeData.currentTime, activeData.endTime) >= 0
    ) {
      // Nothing is newer than what a live view shows, and it goes on showing it
      setStatus({ type: "none", direction, staysTrue: false });
      return;
    }

    // While playing, a step looks twice: before it pauses, and from where playback stopped
    let known: Time | undefined;
    step(
      {
        kind: "changes",
        label: path,
        find: async (from, _direction, moved) => {
          if (known && compare(known, from) === (direction === "forward" ? 1 : -1)) {
            return known;
          }
          if (isCanceled()) {
            return undefined;
          }
          running.current = direction;
          const signal = AbortSignal.any([canceled, moved]);
          let percent: number | undefined;
          let shownAt: number | undefined;
          const showProgress = () => {
            shownAt = performance.now();
            show({ type: "searching", percent });
          };
          // Also while the first message takes long to arrive
          const timer = setTimeout(showProgress, SHOW_PROGRESS_AFTER_MS);
          try {
            const result = await find(direction, from, signal, (next) => {
              percent = next;
              if (
                shownAt != undefined &&
                !signal.aborted &&
                performance.now() - shownAt >= PROGRESS_INTERVAL_MS
              ) {
                showProgress();
              }
            });
            if (!result || signal.aborted) {
              show(IDLE);
              return undefined;
            }
            known = result.time;
            show(
              result.time
                ? { type: "found", time: result.time }
                : isNewLiveTopic
                  ? { type: "problem", problem: "notRecorded" }
                  : { type: "none", direction, staysTrue: result.staysTrue === true },
            );
            return result.time;
          } catch (err) {
            show(
              err instanceof UnreadableError
                ? { type: "problem", problem: "unreadable" }
                : { type: "error", message: toError(err).message },
            );
            return undefined;
          } finally {
            clearTimeout(timer);
            if (!isCanceled()) {
              running.current = undefined;
            }
          }
        },
      },
      direction,
    );
  };

  return {
    status,
    isTime,
    go: (direction) => {
      if (path === "") {
        return;
      }
      if (isTime) {
        goToTime();
      } else {
        goToMatch(direction);
      }
    },
    stop: () => {
      const hasStopped = stop();
      if (hasStopped) {
        setStatus(IDLE);
      }
      return hasStopped;
    },
  };
}

class UnreadableError extends Error {}

/** The messages a player reads, under the name `topic`. Ending it ends the read at once. */
function messagesOf(
  iterator: NonNullable<ReturnType<MessagePipelineContext["getBatchIterator"]>>,
  topic: string,
): AsyncIterable<MessageEvent> {
  return {
    [Symbol.asyncIterator]: () => ({
      // Not a generator, which would finish its pending read before it ends
      next: async () => {
        for (;;) {
          const result = await iterator.next();
          if (result.done === true) {
            return { done: true, value: undefined };
          }
          if (result.value.type === "message-event") {
            const { msgEvent } = result.value;
            return {
              done: false,
              value: msgEvent.topic === topic ? msgEvent : { ...msgEvent, topic },
            };
          }
        }
      },
      return: async () => {
        await iterator.return?.();
        return { done: true, value: undefined };
      },
    }),
  };
}
