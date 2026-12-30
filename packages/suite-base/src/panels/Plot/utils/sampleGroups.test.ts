// SPDX-License-Identifier: MPL-2.0

import { SampleGroups } from "./sampleGroups";

describe("SampleGroups", () => {
  const xs = Float64Array.of(0, 1, 2, 3);
  const ys = Float64Array.of(2, 4, NaN, 9);

  it("folds rows into one group and leaves out gaps", () => {
    const groups = new SampleGroups();
    groups.merge(1, 0, xs, ys);
    groups.merge(2, 0, xs, ys);
    groups.merge(3, 0, xs, ys);

    const { sample, ...group } = groups.get(0, xs[0]!, ys[0]!);
    expect(group.count).toBe(3);
    expect(group.meanX).toBeCloseTo(4 / 3);
    expect(group.mean).toBeCloseTo(5);
    // (2 - 5)^2 + (4 - 5)^2 + (9 - 5)^2
    expect(group.squaredDeviations).toBeCloseTo(26);
    expect([group.min, group.max]).toEqual([2, 9]);
    expect([2, 4, 9]).toContain(sample);
  });

  it("forgets the groups of removed rows", () => {
    const groups = new SampleGroups();
    groups.merge(1, 0, xs, ys);

    // More rows than ever had a group
    groups.remove(0, 5000, 6000);

    expect(groups.get(0, 7, 8)).toMatchObject({ count: 1, meanX: 7, mean: 8 });
  });

  it("moves the groups behind removed rows", () => {
    const groups = new SampleGroups();
    const x = Float64Array.from({ length: 3000 }, (_, i) => i);
    groups.merge(2501, 2500, x, x);

    groups.remove(100, 1600, 3000);

    expect(groups.get(1000, 0, 0)).toMatchObject({ count: 2, meanX: 2500.5 });
    expect(groups.get(1001, 7, 8)).toMatchObject({ count: 1, meanX: 7 });
  });

  it("leaves out samples without a finite x", () => {
    const groups = new SampleGroups();
    const x = Float64Array.of(Infinity, 1, -Infinity, 3);
    const y = Float64Array.of(100, 2, 100, 4);
    for (const row of [1, 2, 3]) {
      groups.merge(row, 0, x, y);
    }

    expect(groups.get(0, x[0]!, y[0]!)).toMatchObject({ count: 2, meanX: 2, mean: 3, max: 4 });
  });

  it("picks each sample of a group about equally often", () => {
    const groups = new SampleGroups();
    const values = Float64Array.of(0, 1, 2, 3);
    const picked = [0, 0, 0, 0];
    for (let i = 0; i < 4000; i++) {
      groups.clear(0);
      for (const row of [1, 2, 3]) {
        groups.merge(row, 0, xs, values);
      }
      picked[groups.get(0, 0, 0).sample]! += 1;
    }
    for (const count of picked) {
      expect(count).toBeGreaterThan(800);
      expect(count).toBeLessThan(1200);
    }
  });
});
