// SPDX-License-Identifier: MPL-2.0

import { fromSec, toSec } from "@foxglove/rostime";

import { PathSampleColumns } from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";

import { findStateChange } from "./stateChanges";
import type { StateTransitionPath } from "./types";

const series = (value: string, extra: Partial<StateTransitionPath> = {}): StateTransitionPath => ({
  value,
  timestampMethod: "receiveTime",
  ...extra,
});

/** One sample a second from `start` on; an array holds several matches */
const samples = (values: unknown[], start = 0) =>
  PathSampleColumns.from(
    values.map((value, i) => ({
      receiveTime: fromSec(start + i),
      headerStamp: undefined,
      constantName: undefined,
      ...(Array.isArray(value)
        ? {
            count: value.length,
            value: undefined,
            items: value.map((item: unknown) => ({
              count: 1,
              value: item,
              constantName: undefined,
            })),
          }
        : { count: 1, value }),
    })),
  );

type Args = Parameters<typeof findStateChange>;
/** Every change, by stepping from one end to the other */
const walk = (paths: Args[0], blocks: Args[1], direction: Args[3]) => {
  const times: number[] = [];
  let at = fromSec(direction === "forward" ? -1 : 100);
  for (;;) {
    const next = findStateChange(paths, blocks, at, direction);
    if (!next) {
      return times;
    }
    times.push(toSec(next));
    at = next;
  }
};

describe("findStateChange", () => {
  it("goes to each change of any series, both ways", () => {
    const paths = [series("/a.mode"), series("/a.on")];
    const blocks = [
      { "/a.mode": samples(["x", "x", "y", "y"]), "/a.on": samples([true, true, true, false]) },
      // The next range goes on with the state of the one before
      { "/a.mode": samples(["y", "x"], 4) },
    ];
    expect(walk(paths, blocks, "forward")).toEqual([0, 2, 3, 5]);
    expect(walk(paths, blocks, "backward")).toEqual([5, 3, 2, 0]);
  });

  it("goes to where a condition becomes true", () => {
    const paths = [series("/a.speed", { condition: "> 50" })];
    const blocks = [{ "/a.speed": samples([10, 60, 70, 20, 51]) }];
    expect(walk(paths, blocks, "forward")).toEqual([1, 4]);
  });

  it("starts anew after a gap, and skips values that are no state", () => {
    const blocks = [{ "/a.mode": samples(["x", null, null, "x", Number.NaN, "x"]) }];
    expect(walk([series("/a.mode")], blocks, "forward")).toEqual([0, 3]);
  });

  it("follows each element of an expanded array", () => {
    const blocks = [
      {
        "/a.modes[:]": samples([
          [1, 1],
          [1, 1],
          [1, 2],
          [3, 2],
        ]),
      },
    ];
    const path = series("/a.modes[:]", { arrayExpansion: "byIndex" });
    expect(walk([path], blocks, "forward")).toEqual([0, 2, 3]);
    expect(walk([series("/a.modes[:]")], blocks, "forward")).toEqual([]);
  });
});
