// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import {
  andPointMasks,
  filterComparisons,
  isFilterVariable,
  pointFiltersMask,
  MessagePathFilter,
  MessagePathModifier,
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
  /** The ones that read nothing but the position, which every scan keeps */
  positionFilters: readonly MessagePathFilter[];
  fieldFilters: readonly MessagePathFilter[];
  /** What `fieldFilters` read */
  fields: readonly string[];
};

const POSITION = new Set(["x", "y", "z"]);

/** Types whose numbers stay the same in the decoded positions, which are float32 */
const EXACT_TYPES = new Set(["int8", "uint8", "int16", "uint16", "float16", "float32"]);

/**
 * `filters` as they apply with these variables to points with the fields `columns`; undefined if
 * there are none
 */
export function createPointFilter(
  text: string,
  filters: readonly MessagePathFilter[],
  variables: ReadonlyMap<string, unknown>,
  columns: PointLayout["columns"],
): PointFilter | undefined {
  if (filters.length === 0) {
    return undefined;
  }
  const names = [...columns.keys()];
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
  const filled = filters.map((filter) =>
    fillInGlobalVariablesInFilter(filter, values as GlobalVariables),
  );
  const isDistance = (modifier: MessagePathModifier | undefined) =>
    (modifier?.name === "norm" || modifier?.name === "magnitude") && modifier.args.length === 0;
  const fieldsOf = (filter: MessagePathFilter) =>
    filterComparisons(filter).flatMap(({ path, modifiers: [first] = [] }) => {
      if (path.length > 0) {
        return path;
      }
      const args = (first?.args ?? []).flatMap(
        (arg) => (Array.isArray(arg) ? arg : []) as string[],
      );
      // Other functions of the whole point can read any field
      return isDistance(first) ? [...POSITION] : args.length > 0 ? args : names;
    });
  // A distance is rounded anyway
  const isExact = (filter: MessagePathFilter, name: string) =>
    EXACT_TYPES.has(columns.get(name)?.type ?? "") ||
    filterComparisons(filter).every(
      ({ path, modifiers }) => path.length === 0 && isDistance(modifiers?.[0]),
    );
  // Scans of a cloud without z have positions with one, so only fields of the cloud count
  const [positionFilters, fieldFilters] = _.partition(filled, (filter) =>
    fieldsOf(filter).every(
      (name) => POSITION.has(name) && columns.has(name) && isExact(filter, name),
    ),
  );
  return {
    key: used.length > 0 ? `${text} ${JSON.stringify(values)}` : text,
    filters: filled,
    positionFilters,
    fieldFilters,
    fields: _.uniq(fieldFilters.flatMap(fieldsOf)),
  };
}

export function pointFilterMask(
  { filters }: PointFilter,
  layout: PointLayout,
): PointMask | undefined {
  return pointFiltersMask(layout, filters);
}

/** The mask of a scan from its positions and, for `fieldFilters`, the layout of its fields */
export function scanFilterMask(
  { positionFilters, fieldFilters }: PointFilter,
  positions: Float32Array,
  fields: PointLayout | undefined,
): PointMask | undefined {
  const mask = pointFiltersMask(positionLayout(positions), positionFilters);
  const fieldMask = fields && pointFiltersMask(fields, fieldFilters);
  return mask && fieldMask ? andPointMasks(mask, fieldMask) : (mask ?? fieldMask);
}

export function isPointVisible(mask: PointMask | undefined, index: number): boolean {
  return mask == undefined || ((mask[index >>> 5] ?? 0) & (1 << (index & 31))) !== 0;
}

/** The layout of decoded positions, for filters that read nothing else */
function positionLayout(positions: Float32Array): PointLayout {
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
