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
const walk = (
  paths: Args[0],
  blocks: Args[1],
  direction: Args[3],
  { isFromStart } = { isFromStart: true },
) => {
  const times: number[] = [];
  let at = fromSec(direction === "forward" ? -1 : 100);
  for (;;) {
    const next = findStateChange(paths, blocks, at, direction, () => isFromStart);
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

  it("goes to the start and end of a gap, and skips values that are no state", () => {
    const blocks = [{ "/a.mode": samples(["x", null, null, "x", Number.NaN, "x"]) }];
    expect(walk([series("/a.mode")], blocks, "forward")).toEqual([0, 1, 3]);
  });

  it("doesn't take the first sample for a change where earlier ones are missing", () => {
    const blocks = [{ "/a.mode": samples(["x", "x", "y"]) }];
    expect(walk([series("/a.mode")], blocks, "backward", { isFromStart: false })).toEqual([2]);
    const condition = [series("/a.mode", { condition: "== x" })];
    expect(walk(condition, blocks, "backward", { isFromStart: false })).toEqual([]);
  });

  it("carries the state from before a cut history", () => {
    const columns = samples(["x", "y"]);
    vi.spyOn(columns, "startsWithContext").mockReturnValue(true);
    expect(walk([series("/a.mode")], [{ "/a.mode": columns }], "forward")).toEqual([1]);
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
    // By value: where 1 and 2 come and go
    const byValue = series("/a.modes[:]", { arrayExpansion: "byValue" });
    const values = [
      {
        "/a.modes[:]": samples([
          [1, 2],
          [1, 2],
          [1, 3],
        ]),
      },
    ];
    expect(walk([byValue], values, "forward")).toEqual([0, 2]);
    expect(walk([series("/a.modes[:]")], blocks, "forward")).toEqual([]);
  });
});
