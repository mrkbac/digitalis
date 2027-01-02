// SPDX-License-Identifier: MPL-2.0

import { type Time, compare, fromMillis, toMillis } from "@foxglove/rostime";

import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { type MatchSearch, type MatchState, findMatch } from "./findMatch";

const STATES: Record<string, MatchState> = { ".": "no", T: "yes", v: "value" };

/** A topic with one message every `stepMs`, whose states are the letters of `text` */
function setup(text: string, stepMs = 1000) {
  const messages = text
    .split("")
    .map(
      (letter, i) =>
        ({ topic: "/a", receiveTime: fromMillis(i * stepMs), message: letter }) as MessageEvent,
    );
  const ranges: [number, number][] = [];
  const abort = new AbortController();
  const find = async (
    direction: "forward" | "backward",
    fromMs: number,
    options: Partial<MatchSearch> = {},
  ) => {
    const result = await findMatch({
      async *read({ start, end }: { start: Time; end: Time }) {
        ranges.push([toMillis(start), toMillis(end)]);
        for (const message of messages) {
          if (compare(message.receiveTime, start) >= 0 && compare(message.receiveTime, end) <= 0) {
            yield message;
          }
        }
      },
      createMatcher: () => (message) => STATES[message.message as string]!,
      needsHistory: false,
      from: fromMillis(fromMs),
      direction,
      start: fromMillis(0),
      end: fromMillis((text.length - 1) * stepMs),
      signal: abort.signal,
      ...options,
    });
    return result.time ? toMillis(result.time) / stepMs : result.staysTrue === true ? "stays" : "-";
  };
  return { find, ranges, abort };
}

describe("findMatch", () => {
  it.each([
    // index:  0123456789
    ["forward", "..TT..TT..", 0, 2],
    ["forward", "..TT..TT..", 2, 6],
    ["forward", "..TT..TT..", 2500, 6],
    ["forward", "..TT..TT..", 6, "-"],
    ["forward", "..TTTTTTTT", 4, "stays"],
    ["forward", "T.........", 0, "-"],
    ["backward", "..TT..TT..", 9, 6],
    ["backward", "..TT..TT..", 7, 6],
    ["backward", "..TT..TT..", 6, 2],
    ["backward", "..TT..TT..", 2, "-"],
    ["backward", "TTTT......", 9, 0],
    ["backward", "TTTTTTTTTT", 9, 0],
    ["backward", "TTTTTTTTTT", 0, "-"],
    ["forward", "v.vv", 0, 2],
    ["forward", "v.vv", 2, 3],
    ["backward", "v.vv", 3, 2],
    ["backward", "v.vv", 2, 0],
  ] as const)("goes %s in %s from %d", async (direction, text, from, expected) => {
    const fromMs = from > 100 ? from : from * 1000;
    expect(await setup(text).find(direction, fromMs)).toBe(expected);
    expect(await setup(text).find(direction, fromMs, { needsHistory: true })).toBe(expected);
  });

  it("finds where a long match began, across the windows it reads back", async () => {
    for (const length of [2, 3, 5, 6, 7, 20, 61, 62, 63, 200]) {
      const text = `T.${"T".repeat(length)}`;
      expect(await setup(text).find("backward", length * 1000 + 1000)).toBe(2);
    }
  });

  it("agrees with looking at every message", async () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let round = 0; round < 60; round++) {
      let on = false;
      const text = Array.from({ length: 80 }, () => {
        on = random() < 0.15 ? !on : on;
        return on ? "T" : ".";
      }).join("");
      const begins = text
        .split("")
        .flatMap((letter, i) => (letter === "T" && text[i - 1] !== "T" ? [i] : []));
      const from = Math.floor(random() * 80);
      const next = begins.find((i) => i > from) ?? (/^T+$/.test(text.slice(from)) ? "stays" : "-");
      const previous = begins.findLast((i) => i < from) ?? "-";
      expect(await setup(text).find("forward", from * 1000)).toBe(next);
      expect(await setup(text).find("backward", from * 1000)).toBe(previous);
    }
  });

  it("reads only as far back as needed", async () => {
    const { find, ranges } = setup(`${".".repeat(1000)}T.`);
    expect(await find("backward", 1_001_000)).toBe(1000);
    expect(ranges.every(([start]) => start > 990_000)).toBe(true);
  });

  it("ends when it is canceled", async () => {
    const { find, abort, ranges } = setup(".".repeat(1000));
    const found = find("backward", 999_000);
    abort.abort();
    expect(await found).toBe("-");
    expect(ranges.length).toBeLessThanOrEqual(1);
  });

  it("ends at once when it is canceled during a slow read", async () => {
    const abort = new AbortController();
    const end = vi.fn(async () => ({ done: true as const, value: undefined }));
    const found = setup("...").find("forward", 0, {
      signal: abort.signal,
      read: () => ({
        [Symbol.asyncIterator]: () => ({
          next: async () => await new Promise<never>(() => {}),
          return: end,
        }),
      }),
    });
    setTimeout(() => {
      abort.abort();
    }, 5);
    expect(await found).toBe("-");
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("gives the app turns during a long search, and says how far it is", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 1));
    const onProgress = vi.fn();
    let turns = 0;
    const interval = setInterval(() => turns++, 0);
    await setup(".".repeat(2000)).find("forward", 0, { onProgress });
    clearInterval(interval);
    vi.restoreAllMocks();
    expect(onProgress.mock.calls.length).toBeGreaterThan(50);
    expect(turns).toBeGreaterThan(10);
  });
});
