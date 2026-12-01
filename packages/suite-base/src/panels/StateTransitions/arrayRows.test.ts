/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { renderHook } from "@testing-library/react";

import { PathSampleColumns } from "@lichtblick/suite-base/components/MessagePathSyntax/PathSampleColumns";
import type { MessageEvent } from "@lichtblick/suite-base/players/types";

import useStateTransitionsData from "./hooks/useStateTransitionsData";
import { StateTransitionPath } from "./types";

type Item = { value: unknown; constantName?: string };

function columnsOf(arrays: Item[][], { keepItems = true } = {}): PathSampleColumns {
  const columns = new PathSampleColumns(1000);
  if (keepItems) {
    columns.keepItems();
  }
  arrays.forEach((items, sec) => {
    const message = { receiveTime: { sec, nsec: 0 }, message: {} } as MessageEvent;
    columns.pushMessage(
      message,
      items.map(({ value, constantName }) => ({ value, constantName, path: "/a.b[:]" })),
    );
  });
  return columns;
}

function rowsOf(path: StateTransitionPath, columns: PathSampleColumns) {
  const { result } = renderHook(() =>
    useStateTransitionsData([path], { sec: 0, nsec: 0 }, {}, [{ [path.value]: columns }], false),
  );
  return result.current;
}

const path = (arrayExpansion: StateTransitionPath["arrayExpansion"]): StateTransitionPath => ({
  value: "/a.b[:]",
  timestampMethod: "receiveTime",
  arrayExpansion,
});

const OK = { value: 0, constantName: "OK" };
const WARN = { value: 1, constantName: "WARN" };
const ERROR = { value: 2, constantName: "ERROR" };

describe("array rows", () => {
  it("draws nothing for a path matching several values by default", () => {
    const result = rowsOf(
      path(undefined),
      columnsOf([[{ value: 1 }, { value: 2 }]], { keepItems: false }),
    );
    expect(result.pathState[0]!.isArray).toBe(true);
    expect(result.data.datasets.flatMap((dataset) => dataset.data)).toEqual([]);
    expect(result.rows).toEqual([{ top: 0, span: 9, lanes: undefined }]);
  });

  it("keeps each distinct array once", () => {
    const columns = columnsOf([
      [{ value: 1 }, { value: 2 }],
      [{ value: 1 }, { value: 2 }],
      [{ value: 1 }, { value: 3 }],
      [{ value: 1 }, { value: 2 }],
    ]);
    expect(columns.distinctValues()).toBe(2);
    expect(columns.sampleValue(2).items?.map((item) => item.value)).toEqual([1, 3]);
    expect(columns.sameValue(0, 3)).toBe(true);
  });

  it("gives each element its own row, with a gap where the array is shorter", () => {
    const result = rowsOf(
      path("byIndex"),
      columnsOf([[{ value: 5 }, { value: 7 }], [{ value: 6 }], [{ value: 6 }, { value: 8 }]]),
    );
    expect(result.pathState[0]!.isArray).toBe(false);
    expect(result.rows[0]!.lanes!.map((lane) => [lane.label, lane.y])).toEqual([
      ["[0]", -9],
      ["[1]", -13],
    ]);
    expect(result.rows[0]!.span).toBe(13);
    const [first, second] = result.data.datasets;
    expect(first!.data.map((datum) => [datum!.x, datum!.label])).toEqual([
      [0, "5"],
      [1, "6"],
      [2, undefined],
    ]);
    expect(second!.data.map((datum) => [datum!.x, datum!.label ?? datum!.y])).toEqual([
      [0, "7"],
      [1, Number.NaN],
      [2, "8"],
    ]);
  });

  it("gives each value seen its own row, filled while the array holds it", () => {
    const result = rowsOf(
      path("byValue"),
      columnsOf([[WARN], [WARN, ERROR], [ERROR], [], [], [OK, WARN]]),
    );
    expect(result.rows[0]!.lanes!.map((lane) => lane.label)).toEqual([
      "OK (0)",
      "WARN (1)",
      "ERROR (2)",
    ]);
    const [ok, warn, error] = result.data.datasets.map((dataset) =>
      dataset.data.map((datum) => [datum!.x, Number.isNaN(datum!.y) ? "gap" : datum!.value]),
    );
    expect(ok).toEqual([
      [0, "gap"],
      [5, 0],
    ]);
    expect(warn).toEqual([
      [0, 1],
      [1, 1],
      [2, "gap"],
      [5, 1],
    ]);
    // One gap for the whole absent stretch, not one per message.
    expect(error).toEqual([
      [0, "gap"],
      [1, 2],
      [2, 2],
      [3, "gap"],
    ]);
  });

  it("keeps rows apart when the samples are thinned", () => {
    const arrays = Array.from({ length: 400 }, (_, i) => (i % 2 === 0 ? [OK, WARN] : [ERROR]));
    const columns = new PathSampleColumns(40);
    columns.keepItems();
    const later = columnsOf(arrays);
    for (const sample of later.toArray()) {
      columns.push(sample);
    }
    const result = rowsOf(path("byValue"), columns);
    expect(result.rows[0]!.lanes).toHaveLength(3);
  });
});
