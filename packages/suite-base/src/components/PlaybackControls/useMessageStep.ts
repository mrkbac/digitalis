// SPDX-License-Identifier: MPL-2.0

import { useCallback, useEffect, useRef } from "react";

import Logger from "@digitalis/log";
import { useTrimStoreApi } from "@digitalis/suite-base/components/ExportRecordingDialog/trimStore";
import {
  useMessagePipelineGetter,
  useMessagePipelineSubscribe,
} from "@digitalis/suite-base/components/MessagePipeline";
import { usePostBroadcast } from "@digitalis/suite-base/util/broadcast/useBroadcast";

import type { Presses, StepBy, StepControls } from "./stepToMessage";

const log = Logger.getLogger(__filename);

export type StepByMessage = (
  by: StepBy,
  direction: "forward" | "backward",
  event?: Pick<KeyboardEvent, "repeat">,
) => void;

/**
 * Moves the playhead to the next or previous message on a topic, or moment of a panel. Steps run one after the other,
 * each from where the last one arrived: quick presses all count, while a held key goes as fast as
 * panels can show the messages and stops when it is let go.
 */
export function useMessageStep({
  play,
  pause,
  seek,
}: Pick<StepControls, "play" | "pause" | "seek">): StepByMessage {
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

  return useCallback(
    (by, direction, event) => {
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
          if (running.abort.signal.aborted) {
            return;
          }
          const { stepToMessage } = await import("./stepToMessage");
          const controls: StepControls = {
            play,
            pause,
            seek,
            postBroadcast,
            getPipeline,
            subscribePipeline,
            getCut: trim.getState,
          };
          await stepToMessage(controls, by, direction, running);
        })
        .catch((error: unknown) => {
          log.warn(`Could not step on ${typeof by === "string" ? by : by.label}`, error);
        })
        .finally(() => {
          running.count--;
        });
    },
    [getPipeline, pause, play, postBroadcast, seek, subscribePipeline, trim],
  );
}
