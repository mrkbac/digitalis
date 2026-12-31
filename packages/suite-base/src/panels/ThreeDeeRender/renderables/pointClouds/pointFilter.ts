// SPDX-License-Identifier: MPL-2.0

import {
  filterComparisons,
  isFilterVariable,
  pointFiltersMask,
  MessagePathFilter,
  PointLayout,
  PointMask,
} from "@digitalis/message-path";
import { fillInGlobalVariablesInFilter } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import type { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";

/** Filters with their variables filled in */
export type PointFilter = {
  /** The same for filters that match the same points */
  key: string;
  filters: readonly MessagePathFilter[];
  /** Whether they read nothing but the position, which every scan keeps */
  readsOnlyPosition: boolean;
};

const POSITION = new Set(["x", "y", "z"]);

/** `filters` as they apply with these variables; undefined if there are none */
export function createPointFilter(
  text: string,
  filters: readonly MessagePathFilter[],
  variables: ReadonlyMap<string, unknown>,
): PointFilter | undefined {
  if (filters.length === 0) {
    return undefined;
  }
  const comparisons = filters.flatMap(filterComparisons);
  const used = comparisons.flatMap(({ value, modifiers = [] }) => [
    ...(isFilterVariable(value) ? [value.variableName] : []),
    ...modifiers.flatMap(({ args }) =>
      args.flatMap((arg) =>
        typeof arg === "object" && "variableName" in arg ? [arg.variableName] : [],
      ),
    ),
  ]);
  const values = Object.fromEntries(used.map((name) => [name, variables.get(name)]));
  return {
    key: used.length > 0 ? `${text} ${JSON.stringify(values)}` : text,
    filters: filters.map((filter) =>
      fillInGlobalVariablesInFilter(filter, values as GlobalVariables),
    ),
    readsOnlyPosition: comparisons.every(({ path }) => path.every((name) => POSITION.has(name))),
  };
}

export function pointFilterMask(
  { filters }: PointFilter,
  layout: PointLayout,
): PointMask | undefined {
  return pointFiltersMask(layout, filters);
}

export function isPointVisible(mask: PointMask | undefined, index: number): boolean {
  return mask == undefined || ((mask[index >>> 5] ?? 0) & (1 << (index & 31))) !== 0;
}

/** The layout of decoded positions, for filters that read nothing else */
export function positionLayout(positions: Float32Array): PointLayout {
  const count = positions.length / 3;
  return {
    view: new DataView(positions.buffer, positions.byteOffset, positions.byteLength),
    count,
    step: 12,
    width: count,
    rowStep: count * 12,
    littleEndian: new Uint8Array(new Uint16Array([1]).buffer)[0] === 1,
    columns: new Map([
      ["x", { offset: 0, type: "float32" }],
      ["y", { offset: 4, type: "float32" }],
      ["z", { offset: 8, type: "float32" }],
    ]),
  };
}
