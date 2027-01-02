// SPDX-License-Identifier: MPL-2.0

import { type Time, add, compare, subtract } from "@foxglove/rostime";

import type { MessageEvent } from "@digitalis/suite-base/players/types";

const ONE_NANOSECOND: Time = Object.freeze({ sec: 0, nsec: 1 });
const FIRST_WINDOW: Time = Object.freeze({ sec: 2, nsec: 0 });
/** How long a search works before the app gets a turn */
const SLICE_MS = 10;

/**
 * What a message says about a search: a condition is true or not, or it has a value, and each
 * message with one is a match of its own.
 */
export type MatchState = "no" | "yes" | "value";

export type MatchSearch = {
  /** Messages in a range, both ends inclusive, oldest first */
  read: (range: { start: Time; end: Time }) => AsyncIterable<MessageEvent>;
  /** A new one for every read, since time-series functions remember the messages before */
  createMatcher: () => (message: MessageEvent) => MatchState;
  /** Results depend on all messages before, so that reads have to begin at the start */
  needsHistory: boolean;
  from: Time;
  direction: "forward" | "backward";
  start: Time;
  end: Time;
  signal: AbortSignal;
  /** Called now and then with how far it is */
  onProgress?: (time: Time) => void;
};

export type MatchResult = {
  /** Undefined if there is none that way */
  time: Time | undefined;
  /** There is none because the condition is true already, from there to the end */
  staysTrue?: boolean;
};

/** Gives the app a turn, which awaiting messages that are there already doesn't */
async function nextTask(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * `messages`, giving the app turns in between. Ends as soon as `signal` aborts, also while a read
 * from a slow disk or network is under way.
 */
export async function* readInSlices(
  messages: AsyncIterable<MessageEvent>,
  signal: AbortSignal,
  onProgress?: (time: Time) => void,
): AsyncGenerator<MessageEvent> {
  let cancelRead = () => {};
  const onAbort = () => {
    cancelRead();
  };
  signal.addEventListener("abort", onAbort);
  const isCanceled = () => signal.aborted;
  const iterator = messages[Symbol.asyncIterator]();
  // A promise for each read: racing them with a lasting one would keep every message in memory
  const read = async () =>
    await new Promise<IteratorResult<MessageEvent> | undefined>((resolve, reject) => {
      cancelRead = () => {
        resolve(undefined);
      };
      iterator.next().then(resolve, reject);
    });
  let sliceStart = performance.now();
  try {
    while (!isCanceled()) {
      const next = await read();
      if (!next || next.done === true) {
        return;
      }
      if (performance.now() - sliceStart > SLICE_MS) {
        onProgress?.(next.value.receiveTime);
        await nextTask();
        sliceStart = performance.now();
      }
      if (isCanceled()) {
        return;
      }
      yield next.value;
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    // Not awaited: it can wait for the read that is under way
    iterator.return?.().catch(() => {});
  }
}

/** Messages of a range with what they say, until the search is canceled */
async function* states(
  { read, createMatcher, signal, onProgress }: MatchSearch,
  range: { start: Time; end: Time },
): AsyncGenerator<{ time: Time; state: MatchState }> {
  if (signal.aborted || compare(range.start, range.end) > 0) {
    return;
  }
  const match = createMatcher();
  for await (const message of readInSlices(read(range), signal, onProgress)) {
    yield { time: message.receiveTime, state: match(message) };
  }
}

/** Ranges from `time` back to `floor`, each twice as long as the one after it */
function* windowsBefore(time: Time, floor: Time): Generator<{ start: Time; end: Time }> {
  let end = time;
  let size = FIRST_WINDOW;
  while (compare(end, floor) >= 0) {
    const room = subtract(end, floor);
    const start = compare(room, size) <= 0 ? floor : subtract(end, size);
    yield { start, end };
    if (compare(start, floor) === 0) {
      return;
    }
    end = subtract(start, ONE_NANOSECOND);
    size = add(size, size);
  }
}

/** Whether the condition is true at `time`: what its latest message says */
async function isTrueAt(search: MatchSearch, time: Time): Promise<boolean> {
  for (const range of windowsBefore(time, search.start)) {
    let last: MatchState | undefined;
    for await (const { state } of states(search, range)) {
      last = state;
    }
    if (last || search.signal.aborted) {
      return last === "yes";
    }
  }
  return false;
}

async function findNext(search: MatchSearch): Promise<MatchResult> {
  const { from, start, end, needsHistory } = search;
  let wasTrue = !needsHistory && (await isTrueAt(search, from));
  const range = { start: needsHistory ? start : add(from, ONE_NANOSECOND), end };
  for await (const { time, state } of states(search, range)) {
    if (compare(time, from) > 0 && (state === "value" || (state === "yes" && !wasTrue))) {
      return { time };
    }
    wasTrue = state === "yes";
  }
  return { time: undefined, staysTrue: wasTrue };
}

async function findPrevious(search: MatchSearch): Promise<Time | undefined> {
  const { from, start, signal, needsHistory } = search;
  const before = compare(from, start) > 0 ? subtract(from, ONE_NANOSECOND) : undefined;
  if (!before) {
    return undefined;
  }
  // The first message of the window after, if true: where it became true unless it was already
  let pending: Time | undefined;
  for (const range of needsHistory ? [{ start, end: before }] : windowsBefore(before, start)) {
    let first: MatchState | undefined;
    let firstTime: Time | undefined;
    let last: MatchState | undefined;
    let found: Time | undefined;
    for await (const { time, state } of states(search, range)) {
      firstTime ??= time;
      if (state === "value" || (state === "yes" && last != undefined && last !== "yes")) {
        found = time;
      }
      first ??= state;
      last = state;
    }
    if (signal.aborted) {
      return undefined;
    }
    if (last == undefined) {
      continue;
    }
    if (pending && last !== "yes") {
      return pending;
    }
    if (found) {
      return found;
    }
    pending = first === "yes" ? firstTime : undefined;
  }
  return pending;
}

/**
 * The closest time after (or before) `from` where the condition became true, or of a message with
 * a value. A condition that stays true is one match, like in State Transitions; going back from
 * within it leads to its beginning. Reads grow with the distance to the match.
 */
export async function findMatch(search: MatchSearch): Promise<MatchResult> {
  const found =
    search.direction === "forward" ? await findNext(search) : { time: await findPrevious(search) };
  return search.signal.aborted ? { time: undefined } : found;
}
