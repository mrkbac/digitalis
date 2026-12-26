// SPDX-License-Identifier: MPL-2.0

import { findGroupStarts, LogRows } from "./groupRepeats";
import { NormalizedLogMessage } from "./types";

const log = (sec: number, message: string, extra: Partial<NormalizedLogMessage> = {}) => ({
  topic: "/log",
  receiveTime: { sec, nsec: 0 },
  stamp: { sec, nsec: 0 },
  level: 2,
  message,
  name: "/node",
  ...extra,
});

// Runs: a a a | b | a | c c
const items = ["a", "a", "a", "b", "a", "c", "c"].map((message, i) => log(i, message));
const starts = [0, 3, 4, 5];

describe("findGroupStarts", () => {
  it("groups only identical messages in a row", () => {
    expect(findGroupStarts(items)).toEqual(starts);
    expect(findGroupStarts([])).toEqual([]);
  });

  it("keeps messages apart that differ in level or node", () => {
    expect(
      findGroupStarts([log(0, "a"), log(1, "a", { level: 3 }), log(2, "a", { name: "/other" })]),
    ).toEqual([0, 1, 2]);
  });
});

describe("LogRows", () => {
  const itemIndices = (rows: LogRows) =>
    Array.from({ length: rows.count }, (_, row) => rows.itemIndex(row));

  it("gives every message a row without groups", () => {
    const rows = new LogRows(items);
    expect(itemIndices(rows)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(rows.rowOf(5)).toBe(5);
    expect(rows.groupOf(1)).toEqual({ start: 1, end: 2, isExpanded: false });
  });

  it("gives each group one row", () => {
    const rows = new LogRows(items, starts);
    expect(itemIndices(rows)).toEqual([0, 3, 4, 5]);
    expect([-1, 0, 2, 3, 4, 6].map((index) => rows.rowOf(index))).toEqual([-1, 0, 0, 1, 2, 3]);
    expect(rows.groupOf(2)).toEqual({ start: 0, end: 3, isExpanded: false });
    expect(rows.groupOf(6)).toEqual({ start: 5, end: 7, isExpanded: false });
  });

  it("gives each message of an expanded group its row", () => {
    const rows = new LogRows(items, starts, [items[2]!]);
    expect(itemIndices(rows)).toEqual([0, 1, 2, 3, 4, 5]);
    expect([1, 2, 6].map((index) => rows.rowOf(index))).toEqual([1, 2, 5]);
    expect(rows.groupOf(0)).toEqual({ start: 0, end: 3, isExpanded: true });
  });

  it("ignores expanded messages that are gone", () => {
    expect(new LogRows(items, starts, [log(1, "a")]).count).toBe(4);
  });
});
