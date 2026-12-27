// SPDX-License-Identifier: MPL-2.0

import { Time, compare, subtract, toMillis } from "@foxglove/rostime";

import {
  NavigationReads,
  findMessageAtOrBefore,
  findNextMessage,
  initialWindowMs,
} from "@digitalis/suite-base/components/TopicList/topicNavigationReads";
import { TopicStats } from "@digitalis/suite-base/players/types";

const ONE_NANOSECOND: Time = Object.freeze({ sec: 0, nsec: 1 });

/**
 * Stepping back goes to the message before the shown one. Is the shown one older than this, it goes
 * to that one's own time instead, like "previous track" restarting a song: on a sparse topic, the
 * moment its message came is what one looks for.
 */
export const SHOWN_MESSAGE_AGE_MS = 1000;

/**
 * The time of the message on `topic` to step to from `from`, or undefined if there is none.
 * Messages with the same time are one step: playback always shows them together. Reads scale with
 * the distance to the message, not with the recording.
 */
export async function findStepTarget({
  reads,
  signal,
  topic,
  from,
  direction,
  start,
  end,
  stats,
}: {
  reads: NavigationReads;
  signal: AbortSignal;
  topic: string;
  from: Time;
  direction: "forward" | "backward";
  start: Time;
  end: Time;
  stats: TopicStats | undefined;
}): Promise<Time | undefined> {
  if (direction === "forward") {
    // With a known last message the read ends at the first hit; any will do, as only that matters
    const next = await findNextMessage(reads, signal, topic, from, end);
    return next?.targetTime;
  }

  const floor = stats?.firstMessageTime ?? start;
  const windowMs = initialWindowMs(
    stats?.numMessages,
    stats?.firstMessageTime ?? start,
    stats?.lastMessageTime ?? end,
  );
  const shown = await findMessageAtOrBefore(reads, signal, topic, from, floor, windowMs);
  if (!shown || toMillis(subtract(from, shown)) > SHOWN_MESSAGE_AGE_MS) {
    return shown;
  }
  const previous = await findMessageAtOrBefore(
    reads,
    signal,
    topic,
    subtract(shown, ONE_NANOSECOND),
    floor,
    windowMs,
  );
  // Already at the first one, just not exactly at its time
  return previous ?? (compare(shown, from) < 0 && !signal.aborted ? shown : undefined);
}
