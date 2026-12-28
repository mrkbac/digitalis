// SPDX-License-Identifier: MPL-2.0

import { compare } from "@foxglove/rostime";

import type { Immutable, MessageEvent, Time } from "@digitalis/suite";

/**
 * How many messages arrived at a topic's newest receive time: a coarse server clock gives many
 * messages the same time
 */
type ReceiveMark = { time: Immutable<Time>; count: number };

/**
 * For panels that keep what a live source sent. Such a source replays messages when seeking inside
 * its history; those are stored already and must not be added again.
 */
export class LiveReplayFilter {
  /** The newest message seen per topic */
  #newestByTopic = new Map<string, ReceiveMark>();
  /** After a seek: messages up to these marks are replays */
  #replayUntilByTopic = new Map<string, ReceiveMark>();

  /**
   * Note a seek.
   * @returns false if the source clock went back (e.g. a simulation restarted): what is stored is
   * from the old timeline and has to go
   */
  public seek(endTime: Immutable<Time>): boolean {
    const isSameTimeline = [...this.#newestByTopic.values()].every(
      ({ time }) => compare(endTime, time) >= 0,
    );
    if (!isSameTimeline) {
      this.#newestByTopic.clear();
    }
    this.#replayUntilByTopic = new Map(
      [...this.#newestByTopic].map(([topic, mark]) => [topic, { ...mark }]),
    );
    return isSameTimeline;
  }

  /** The messages that are not replays. Each message must pass here once. */
  public takeNew(events: Immutable<MessageEvent[]>): Immutable<MessageEvent[]> {
    const replayUntil = this.#replayUntilByTopic;
    const out =
      replayUntil.size === 0
        ? events
        : events.filter((event) => {
            const until = replayUntil.get(event.topic);
            if (!until) {
              return true;
            }
            const order = compare(event.receiveTime, until.time);
            if (order < 0 || (order === 0 && until.count > 0)) {
              until.count -= order === 0 ? 1 : 0;
              return false;
            }
            replayUntil.delete(event.topic);
            return true;
          });
    for (const event of out) {
      const newest = this.#newestByTopic.get(event.topic);
      if (newest && compare(newest.time, event.receiveTime) === 0) {
        newest.count += 1;
      } else {
        this.#newestByTopic.set(event.topic, { time: event.receiveTime, count: 1 });
      }
    }
    return out;
  }
}
