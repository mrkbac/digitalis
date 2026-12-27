// SPDX-License-Identifier: MPL-2.0

import { type Time, add, compare, subtract, toMillis } from "@foxglove/rostime";
import { useCallback, useEffect, useRef } from "react";

import Logger from "@digitalis/log";
import { Immutable } from "@digitalis/suite";
import {
  clampTimeToCut,
  useTrimStoreApi,
} from "@digitalis/suite-base/components/ExportRecordingDialog/trimStore";
import {
  useMessagePipelineGetter,
  useMessagePipelineSubscribe,
} from "@digitalis/suite-base/components/MessagePipeline";
import type { NavigationReads } from "@digitalis/suite-base/components/TopicList/topicNavigationReads";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { Player, PlayerStateActiveData } from "@digitalis/suite-base/players/types";
import { usePostBroadcast } from "@digitalis/suite-base/util/broadcast/useBroadcast";

const log = Logger.getLogger(__filename);

/**
 * Up to this far, a step forward plays the messages in between, so panels that build on them
 * (video, transforms) get every one. Farther, it seeks: that reads each topic's latest message only.
 */
const MAX_PLAY_THROUGH_MS = 1000;
/** How long the next step waits for the playhead to arrive */
const ARRIVAL_TIMEOUT_MS = 5000;

type StepProps = {
  play: Player["playUntil"];
  pause: NonNullable<Player["pausePlayback"]>;
  seek: NonNullable<Player["seekPlayback"]>;
};

export type StepByMessage = (
  topic: string,
  direction: "forward" | "backward",
  event?: Pick<KeyboardEvent, "repeat">,
) => void;

/** Presses made while a step is under way, which run after it. The user going elsewhere ends them. */
type Presses = {
  abort: AbortController;
  playerId: string;
  count: number;
  /** Where the last step went; undefined before the first one */
  arrivedAt?: Time;
  done: Promise<void>;
};

/**
 * Moves the playhead to the next or previous message on a topic. Steps run one after the other,
 * each from where the last one arrived: quick presses all count, while a held key goes as fast as
 * panels can show the messages and stops when it is let go.
 */
export function useMessageStep({ play, pause, seek }: StepProps): StepByMessage {
  const getPipeline = useMessagePipelineGetter();
  const subscribePipeline = useMessagePipelineSubscribe();
  const postBroadcast = usePostBroadcast();
  const trim = useTrimStoreApi();

  const latestPresses = useRef<Presses>(undefined);
  useEffect(
    () => () => {
      latestPresses.current?.abort.abort();
      latestPresses.current = undefined;
    },
    [],
  );

  /** Resolves once the player's state passes `check`, `signal` aborts, or it takes too long */
  const waitFor = useCallback(
    async (check: (data: Immutable<PlayerStateActiveData>) => boolean, signal: AbortSignal) => {
      const { promise, resolve } = Promise.withResolvers<void>();
      const onUpdate = () => {
        const data = getPipeline().playerState.activeData;
        if (!data || check(data)) {
          resolve();
        }
      };
      const unsubscribe = subscribePipeline(onUpdate);
      const timeout = setTimeout(resolve, ARRIVAL_TIMEOUT_MS);
      signal.addEventListener("abort", onAbort);
      function onAbort() {
        resolve();
      }
      onUpdate();
      await promise;
      signal.removeEventListener("abort", onAbort);
      clearTimeout(timeout);
      unsubscribe();
    },
    [getPipeline, subscribePipeline],
  );

  const step = useCallback(
    async (topic: string, direction: "forward" | "backward", presses: Presses) => {
      const { abort } = presses;
      const { signal } = abort;
      const { findStepTarget } = await import("./findStepTarget");

      const findTarget = async () => {
        const { playerState, getInspectionIterator, getBatchIterator, getMessageAtTime } =
          getPipeline();
        const { activeData, capabilities } = playerState;
        if (!activeData) {
          return undefined;
        }
        const liveHistory = capabilities.includes(PLAYER_CAPABILITIES.liveHistory);
        const reads: NavigationReads = {
          iterateTimes: (name, range) =>
            getInspectionIterator?.([name], range) ??
            getBatchIterator(name, { ...range, liveHistory, includeUndelivered: liveHistory }),
          getMessageAtTime,
          hasIndexedBackfill: capabilities.includes(PLAYER_CAPABILITIES.indexedBackfill),
          isRecorded: (name) => getInspectionIterator?.([name]) != undefined,
        };
        const target = await findStepTarget({
          reads,
          signal,
          topic,
          from: activeData.currentTime,
          direction,
          start: activeData.startTime,
          end: activeData.endTime,
          stats: activeData.topicStats.get(topic),
        });
        // A cut limits playback: the message outside it isn't there to step to
        return target && compare(clampTimeToCut(target, trim.getState()), target) === 0
          ? target
          : undefined;
      };

      const before = getPipeline().playerState.activeData;
      if (before?.isPlaying === true && presses.arrivedAt == undefined) {
        // With nowhere to go, playback just goes on
        if (!(await findTarget()) || signal.aborted) {
          return;
        }
        pause();
        postBroadcast({ type: "pause", time: before.currentTime });
        // The playhead still moves until the player has stopped
        await waitFor((data) => !data.isPlaying, signal);
      }

      const from = presses.arrivedAt ?? getPipeline().playerState.activeData?.currentTime;
      if (!from) {
        return;
      }
      // The user going elsewhere (or opening another recording) wins over the steps left
      const hasMoved = () => {
        const { playerId, activeData } = getPipeline().playerState;
        return (
          playerId !== presses.playerId ||
          !activeData ||
          activeData.isPlaying ||
          compare(activeData.currentTime, from) !== 0
        );
      };
      if (hasMoved()) {
        abort.abort();
        return;
      }
      const unsubscribe = subscribePipeline(() => {
        if (hasMoved()) {
          abort.abort();
        }
      });
      let target: Time | undefined;
      try {
        target = await findTarget();
      } finally {
        unsubscribe();
      }
      if (!target || signal.aborted) {
        return;
      }

      const { capabilities, activeData } = getPipeline().playerState;
      if (
        capabilities.includes(PLAYER_CAPABILITIES.liveHistory) &&
        activeData &&
        compare(target, activeData.endTime) === 0
      ) {
        // A live player takes a seek to the end shown for "go to the newest", past this message
        target = add(target, { sec: 0, nsec: 1 });
      }
      const plays =
        play != undefined &&
        direction === "forward" &&
        toMillis(subtract(target, from)) <= MAX_PLAY_THROUGH_MS;
      if (plays) {
        play(target);
        postBroadcast({ type: "playUntil", time: target });
      } else {
        seek(target);
        postBroadcast({ type: "seek", time: target });
      }
      // Where the player went can differ from what it was asked for, e.g. past a live history's start
      await waitFor(
        (data) => compare(data.currentTime, from) !== 0 && !(plays && data.isPlaying),
        signal,
      );
      presses.arrivedAt = getPipeline().playerState.activeData?.currentTime;
    },
    [getPipeline, pause, play, postBroadcast, seek, subscribePipeline, trim, waitFor],
  );

  return useCallback(
    (topic, direction, event) => {
      let presses = latestPresses.current;
      if (presses && presses.count > 0 && !presses.abort.signal.aborted) {
        if (event?.repeat === true) {
          return;
        }
      } else {
        presses = {
          abort: new AbortController(),
          playerId: getPipeline().playerState.playerId,
          count: 0,
          done: Promise.resolve(),
        };
        latestPresses.current = presses;
      }
      const running = presses;
      running.count++;
      running.done = running.done
        .then(async () => {
          if (!running.abort.signal.aborted) {
            await step(topic, direction, running);
          }
        })
        .catch((error: unknown) => {
          log.warn(`Could not step on ${topic}`, error);
        })
        .finally(() => {
          running.count--;
        });
    },
    [getPipeline, step],
  );
}
