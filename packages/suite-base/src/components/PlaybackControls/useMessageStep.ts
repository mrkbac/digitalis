// SPDX-License-Identifier: MPL-2.0

import { compare, subtract, toMillis } from "@foxglove/rostime";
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

  const queue = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef(0);
  const unmounted = useRef(new AbortController());
  useEffect(() => {
    // Strict mode mounts twice
    const abort = new AbortController();
    unmounted.current = abort;
    return () => {
      abort.abort();
    };
  }, []);

  /** Resolves once the player's data passes `check`, or it takes too long */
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
      signal.addEventListener("abort", () => {
        resolve();
      });
      onUpdate();
      await promise;
      clearTimeout(timeout);
      unsubscribe();
    },
    [getPipeline, subscribePipeline],
  );

  const step = useCallback(
    async (topic: string, direction: "forward" | "backward", signal: AbortSignal) => {
      const before = getPipeline().playerState.activeData;
      if (before?.isPlaying === true) {
        pause();
        postBroadcast({ type: "pause", time: before.currentTime });
        // The playhead still moves until the player has stopped
        await waitFor((data) => !data.isPlaying, signal);
      }
      const { playerState, getInspectionIterator, getBatchIterator, getMessageAtTime } =
        getPipeline();
      const { activeData, capabilities, playerId } = playerState;
      if (!activeData) {
        return;
      }
      const from = activeData.currentTime;
      const liveHistory = capabilities.includes(PLAYER_CAPABILITIES.liveHistory);
      const reads: NavigationReads = {
        iterateTimes: (name, range) =>
          getInspectionIterator?.([name], range) ??
          getBatchIterator(name, { ...range, liveHistory, includeUndelivered: liveHistory }),
        getMessageAtTime,
        hasIndexedBackfill: capabilities.includes(PLAYER_CAPABILITIES.indexedBackfill),
        isRecorded: (name) => getInspectionIterator?.([name]) != undefined,
      };
      const { findStepTarget } = await import("./findStepTarget");
      const target = await findStepTarget({
        reads,
        signal,
        topic,
        from,
        direction,
        start: activeData.startTime,
        end: activeData.endTime,
        stats: activeData.topicStats.get(topic),
      });
      // The user went elsewhere (or opened another recording) meanwhile: that wins
      const now = getPipeline().playerState;
      const moved =
        now.playerId !== playerId ||
        now.activeData == undefined ||
        now.activeData.isPlaying ||
        compare(now.activeData.currentTime, from) !== 0;
      if (!target || signal.aborted || moved) {
        return;
      }
      // A cut limits playback: the message outside it isn't there to step to
      if (compare(clampTimeToCut(target, trim.getState()), target) !== 0) {
        return;
      }
      if (
        play &&
        direction === "forward" &&
        toMillis(subtract(target, from)) <= MAX_PLAY_THROUGH_MS
      ) {
        play(target);
        postBroadcast({ type: "playUntil", time: target });
      } else {
        seek(target);
        postBroadcast({ type: "seek", time: target });
      }
      await waitFor((data) => compare(data.currentTime, target) === 0, signal);
    },
    [getPipeline, pause, play, postBroadcast, seek, trim, waitFor],
  );

  return useCallback(
    (topic, direction, event) => {
      if (event?.repeat === true && waiting.current > 0) {
        return;
      }
      const { signal } = unmounted.current;
      waiting.current++;
      queue.current = queue.current
        .then(async () => {
          if (!signal.aborted) {
            await step(topic, direction, signal);
          }
        })
        .catch((error: unknown) => {
          log.warn(`Could not step on ${topic}`, error);
        })
        .finally(() => {
          waiting.current--;
        });
    },
    [step],
  );
}
