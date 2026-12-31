// SPDX-License-Identifier: MPL-2.0

import { compare, fromSec, subtract } from "@foxglove/rostime";
import { useEffect, useState } from "react";

import Logger from "@digitalis/log";
import {
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectHasCurrentTime,
  selectLastSeekTime,
  selectPlayerId,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { MessageEvent } from "@digitalis/suite-base/players/types";

import { addTransformState, EMPTY_TRANSFORM_STATE, TransformState } from "./tree";

const log = Logger.getLogger(__filename);

/** As far as the 3D panel looks back at first after a seek */
const LOOKBACK = fromSec(2);

/**
 * The transforms of `topics` just before the current time of a recording, read when the panel opens
 * and after each seek. The player sends only the last message of a topic then, but several nodes
 * usually share one: that message alone lacks the frames of all the others. Nothing for a live
 * source, which sends each publisher's last transforms itself.
 */
export function useRecentTransforms(topics: readonly string[]): TransformState {
  const getPipeline = useMessagePipelineGetter();
  const playerId = useMessagePipeline(selectPlayerId);
  const lastSeekTime = useMessagePipeline(selectLastSeekTime);
  const hasCurrentTime = useMessagePipeline(selectHasCurrentTime);
  const [state, setState] = useState(EMPTY_TRANSFORM_STATE);

  useEffect(() => {
    const { playerState, getBatchIterator } = getPipeline();
    const data = playerState.activeData;
    if (!hasCurrentTime || !data) {
      return undefined;
    }
    const end = data.currentTime;
    const earliest = subtract(end, LOOKBACK);
    const start = compare(earliest, data.startTime) > 0 ? earliest : data.startTime;
    const iterators = topics
      .map((topic) => getBatchIterator(topic, { start, end }))
      .filter((iterator) => iterator != undefined);
    let isStopped = false;

    const read = async () => {
      const events: MessageEvent[] = [];
      await Promise.all(
        iterators.map(async (iterator) => {
          for await (const result of iterator) {
            if (isStopped) {
              return;
            }
            if (result.type === "message-event") {
              events.push(result.msgEvent);
            }
          }
        }),
      );
      if (!isStopped && events.length > 0) {
        events.sort((a, b) => compare(a.receiveTime, b.receiveTime));
        setState(addTransformState(EMPTY_TRANSFORM_STATE, events));
      }
    };
    read().catch((err: unknown) => {
      log.error("Reading the transforms before the current time failed:", err);
    });

    return () => {
      isStopped = true;
      for (const iterator of iterators) {
        // Ends a read that still waits for the file
        void iterator.return?.();
      }
      // From before the seek, or of other topics
      setState(EMPTY_TRANSFORM_STATE);
    };
  }, [getPipeline, hasCurrentTime, lastSeekTime, playerId, topics]);

  return state;
}
