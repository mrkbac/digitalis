// SPDX-License-Identifier: MPL-2.0

import { findDropouts } from "./dropouts";

const find = (times: number[], minWidth?: number) =>
  findDropouts(Float64Array.from(times), 0, times.length, times.length, minWidth);

/** `n` times from `from` on, `interval` apart */
const every = (interval: number, from: number, n: number) =>
  Array.from({ length: n }, (_, i) => from + i * interval);

describe("findDropouts", () => {
  it("finds where a regular series paused", () => {
    expect(find([...every(0.1, 0, 20), ...every(0.1, 5, 20)])).toEqual([20]);
  });

  it("finds nothing in a regular series, fast or slow", () => {
    expect(find(every(0.01, 0, 100))).toEqual([]);
    expect(find(every(10, 0, 100))).toEqual([]);
  });

  it("ignores pauses under half a second and a few missing samples", () => {
    expect(find([...every(0.01, 0, 20), ...every(0.01, 0.6, 20)])).toEqual([]);
    expect(find([...every(1, 0, 20), ...every(1, 23, 20)])).toEqual([]);
  });

  it("finds several pauses close to each other", () => {
    const times = [...every(0.1, 0, 8), ...every(0.1, 5, 8), ...every(0.1, 10, 8)];
    expect(find(times)).toEqual([8, 16]);
  });

  it("finds the outages of a series that is on most of the time", () => {
    const times = [0, 1, 2, 3, 4].flatMap((i) => every(0.1, i * 15, 100));
    expect(find(times)).toEqual([100, 200, 300, 400]);
  });

  it("finds a long outage near several shorter ones", () => {
    const times = [
      ...every(0.1, 0, 500),
      ...every(0.1, 60, 75),
      ...every(0.1, 70, 75),
      ...every(0.1, 80, 75),
      ...every(0.1, 90, 500),
    ];
    expect(find(times)).toEqual([500, 575, 650, 725]);
  });

  it("waits for a second sample after a pause", () => {
    expect(find([...every(0.1, 0, 20), 5])).toEqual([]);
    expect(find([...every(0.1, 0, 20), 5, 5.1])).toEqual([20]);
  });

  it.each([2, 3, 5, 10, 50])("finds nothing in steady bursts of %i samples", (n) => {
    const times = Array.from({ length: 20 }, (_, i) => every(0.005, i, n)).flat();
    expect(find(times)).toEqual([]);
  });

  it("finds nothing while a live series gets slower", () => {
    const slow = every(1, 2.9, 10);
    for (let n = 1; n <= slow.length; n++) {
      expect(find([...every(0.1, 0, 20), ...slow.slice(0, n)])).toEqual([]);
    }
  });

  it("finds nothing when the rate changes", () => {
    expect(find([...every(0.1, 0, 20), ...every(2, 3.9, 20)])).toEqual([]);
  });

  it("finds nothing in an irregular series", () => {
    const times: number[] = [];
    let time = 0;
    for (let i = 0; i < 60; i++) {
      time += i % 3 === 0 ? 6 : 0.2;
      times.push(time);
    }
    expect(find(times)).toEqual([]);
  });

  it("finds nothing with too few samples to know the usual interval", () => {
    expect(find([0, 0.1, 10])).toEqual([]);
  });

  it("handles several rows with the same time", () => {
    const rows = [...every(0.1, 0, 10), ...every(0.1, 5, 10)].flatMap((time) => [time, time, time]);
    expect(find(rows)).toEqual([30]);
  });

  it("looks at rows outside the range, but only finds pauses inside", () => {
    const times = Float64Array.from([...every(0.1, 0, 20), ...every(0.1, 5, 20)]);
    expect(findDropouts(times, 19, 21, 40)).toEqual([20]);
    expect(findDropouts(times, 20, 40, 40)).toEqual([]);
  });

  it("skips pauses too narrow to see", () => {
    expect(find([...every(0.1, 0, 20), ...every(0.1, 5, 20)], 10)).toEqual([]);
  });
});
