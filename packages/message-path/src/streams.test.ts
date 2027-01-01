// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { parseMessagePath } from "./parseMessagePath";
import { applyStreamModifier, newStreamState, shiftStreamX } from "./streams";

/** What `path` gives for the samples `ys`, one per second */
function streamOf(path: string, ys: number[]): number[] {
  const out: number[] = [];
  const xs = ys.map((_, i) => i);
  applyStreamModifier(newStreamState(), parseMessagePath(path)!, xs, ys, 0, ys.length, out);
  return out;
}

it.each([
  ["/a.x.derivative() * 3.6", [Number.NaN, 7.2, -3.6]],
  ["1 - /a.x.delta()", [Number.NaN, -1, 2]],
  ["(/a.x.derivative() * 2).abs() + 1", [Number.NaN, 5, 3]],
  ["abs(/a.x.delta())", [Number.NaN, 2, 1]],
  ["/a.x.delta().mul(2) ** 2", [Number.NaN, 16, 4]],
  ["(/a.x + 1).delta() * 10", [Number.NaN, 20, -10]],
  ["/a.x.derivative() > 0", [Number.NaN, 1, 0]],
  ["hypot(/a.x.delta(), 0)", [Number.NaN, 2, 1]],
  ["/a.x.delta().int()", [Number.NaN, 2, -1]],
  ["/a.x.delta().int().mul(2)", [Number.NaN, 4, -2]],
])("applies math after a time-series function: %s", (path, expected) => {
  expect(streamOf(path, [1, 3, 2])).toEqual(expected);
});

it("starts an integral after its first sample and bridges gaps", () => {
  expect(streamOf("/a.x.integral()", [2, 4, Number.NaN, 6])).toEqual([
    Number.NaN,
    3,
    Number.NaN,
    13,
  ]);
});

it("goes on with an integral after x has moved", () => {
  const state = newStreamState();
  const path = parseMessagePath("/a.x.integral()")!;
  const out: number[] = [];
  applyStreamModifier(state, path, [0, 1], [1, 1], 0, 2, out);
  shiftStreamX(state, 100);
  applyStreamModifier(state, path, [-98], [1], 0, 1, out);
  expect(out[0]).toBe(2);
});
