// SPDX-License-Identifier: MPL-2.0

/** Questions asked while the agent answers, kept in memory only */
export type Queue = {
  messages: readonly string[];
  /** Sent as soon as the agent stops: "send now" interrupts the run for it */
  now?: string;
  /** The last run ended normally, so the queue goes out; after an error or a stop it waits */
  ended: boolean;
};

export const emptyQueue: Queue = { messages: [], ended: false };

/** What to send once the agent is idle, one per turn, and the queue left after it */
export function takeNext(queue: Queue): { text: string; rest: Queue } | undefined {
  if (queue.now != undefined) {
    return { text: queue.now, rest: { ...queue, now: undefined } };
  }
  const [first, ...rest] = queue.messages;
  return queue.ended && first != undefined
    ? { text: first, rest: { ...queue, messages: rest } }
    : undefined;
}

/** Send `text` as soon as the agent stops; an earlier one not sent yet goes first in the queue */
export function interrupt(queue: Queue, text: string): Queue {
  const messages = queue.now == undefined ? queue.messages : [queue.now, ...queue.messages];
  return { ...queue, messages, now: text };
}
