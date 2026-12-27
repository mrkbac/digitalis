// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import { PathSampleColumns } from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";
import MessageEventBuilder from "@digitalis/suite-base/testing/builders/MessageEventBuilder";

import { layoutSegments, segmentAt, stateSegments } from "./stateSegments";

const START = fromSec(100);

function columns(values: [sec: number, value: unknown][], maxSamples = 1000): PathSampleColumns {
  const result = new PathSampleColumns(maxSamples);
  result.trackChanges();
  for (const [sec, value] of values) {
    result.pushMessage(
      MessageEventBuilder.messageEvent({ topic: "/state", receiveTime: fromSec(100 + sec) }),
      [{ path: "mode", value }],
    );
  }
  return result;
}

const spans = (samples: PathSampleColumns, condition?: string) =>
  stateSegments(
    samples,
    { value: "/state.mode", timestampMethod: "receiveTime", condition },
    START,
    10,
  ).map(({ start, end, label }) => [start, end, label]);

describe("stateSegments", () => {
  it("ends a state where the next begins, and the last one at the end", () => {
    const samples = columns([
      [1, "IDLE"],
      [2, "IDLE"],
      [3, "RUN"],
      [4, "IDLE"],
    ]);
    expect(spans(samples)).toEqual([
      [1, 3, "IDLE"],
      [3, 4, "RUN"],
      [4, 10, "IDLE"],
    ]);
  });

  it("shows where a condition holds", () => {
    const samples = columns([
      [1, 5],
      [2, 60],
      [3, 70],
      [4, 5],
    ]);
    expect(spans(samples, "> 50")).toEqual([
      [1, 2, "false"],
      [2, 4, "true"],
      [4, 10, "false"],
    ]);
  });

  it("keeps a short state in a long recording", () => {
    const samples = columns(
      Array.from({ length: 5000 }, (_, i) => [i / 1000, i === 2501 ? "ERROR" : "OK"]),
      50,
    );
    expect(spans(samples)).toEqual([
      [0, 2.501, "OK"],
      [2.501, 2.502, "ERROR"],
      [2.502, 10, "OK"],
    ]);
  });
});

describe("layoutSegments and segmentAt", () => {
  const segment = (start: number, end: number, label: string) => ({
    start,
    end,
    label,
    color: "red",
  });

  it("draws short states visibly and leaves out what is before the start", () => {
    const drawn = layoutSegments(
      [segment(-5, -1, "gone"), segment(-1, 5, "a"), segment(5, 5.001, "b"), segment(10, 10, "c")],
      10,
      100,
    );
    expect(drawn.map(({ left, width, segment: { label } }) => [left, width, label])).toEqual([
      [0, 50, "a"],
      [50, 2, "b"],
      [98, 2, "c"],
    ]);
  });

  it("prefers a short state close to the pointer over the long one around it", () => {
    const drawn = layoutSegments(
      [segment(0, 5, "OK"), segment(5, 5.001, "ERROR"), segment(5.001, 10, "OK again")],
      10,
      100,
    );
    expect(segmentAt(drawn, 47, 6)?.label).toBe("ERROR");
    expect(segmentAt(drawn, 55, 6)?.label).toBe("ERROR");
    expect(segmentAt(drawn, 40, 6)?.label).toBe("OK");
    expect(segmentAt(drawn, 80, 6)?.label).toBe("OK again");
    expect(segmentAt([], 80, 6)).toBeUndefined();
  });
});
