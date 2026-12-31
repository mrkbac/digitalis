// SPDX-License-Identifier: MPL-2.0

import { TimeSpans } from "./TimeSpans";

describe("TimeSpans", () => {
  it("says what is missing, like a set of single times", () => {
    // A fixed pseudo random sequence
    let seed = 7;
    const random = (max: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    for (let round = 0; round < 200; round++) {
      const spans = new TimeSpans();
      const times = new Set<number>();
      for (let step = 0; step < 12; step++) {
        const from = random(40);
        const to = from + random(8) - 1;
        if (random(5) === 0) {
          spans.clip({ from: BigInt(from), to: BigInt(from + 20) });
          for (const time of times) {
            if (time < from || time > from + 20) {
              times.delete(time);
            }
          }
        } else {
          spans.add({ from: BigInt(from), to: BigInt(to) });
          for (let time = from; time <= to; time++) {
            times.add(time);
          }
        }
      }
      const missing = spans
        .missing({ from: 5n, to: 35n })
        .flatMap(({ from, to }) =>
          Array.from({ length: Number(to - from) + 1 }, (_, i) => Number(from) + i),
        );
      const expected = Array.from({ length: 31 }, (_, i) => i + 5).filter((t) => !times.has(t));
      expect(missing).toEqual(expected);
      expect(spans.duration()).toBe(BigInt(times.size));
    }
  });

  it("joins spans that touch", () => {
    const spans = new TimeSpans();
    spans.add({ from: 0n, to: 4n });
    spans.add({ from: 5n, to: 9n });
    expect(spans.missing({ from: 0n, to: 9n })).toEqual([]);
  });
});
