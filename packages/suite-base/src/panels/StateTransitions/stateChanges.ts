// SPDX-License-Identifier: MPL-2.0

import { type Time, compare } from "@foxglove/rostime";

import type { PathSampleColumns } from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";

import { type SelectRow, collectArrayRows, makeSelectRow } from "./arrayRows";
import { conditionMatches, parseCondition } from "./condition";
import { isValidValue } from "./messagesToDataset";
import type { SamplesByPath, StateTransitionPath, ValidQueriedDataValue } from "./types";

/**
 * Calls back with the receive time of each change of a series, in order: its first value and every
 * different one after it, or with a condition each time that becomes true.
 */
function forEachChange(
  { condition: conditionText }: StateTransitionPath,
  blocks: readonly PathSampleColumns[],
  selectRow: SelectRow | undefined,
  onChange: (time: Time) => void,
): void {
  const condition = parseCondition(conditionText);
  let last: ValidQueriedDataValue | undefined;
  for (const samples of blocks) {
    for (let i = 0; i < samples.size(); i++) {
      if (i > 0 && samples.sameValue(i - 1, i)) {
        continue;
      }
      // A thinned stretch that held several values
      if (samples.isMixed(i)) {
        last = undefined;
        continue;
      }
      const sample = selectRow ? selectRow(samples.sampleValue(i)) : samples.sampleValue(i);
      if (sample.count !== 1) {
        continue;
      }
      // eslint-disable-next-line @digitalis/strict-equality
      if (sample.value === null) {
        last = undefined; // a gap: the state after it starts anew
        continue;
      }
      if (!isValidValue(sample.value)) {
        continue;
      }
      const value = condition
        ? conditionMatches(condition, sample.value, sample.constantName)
        : sample.value;
      const isChange = value !== last && !(i === 0 && samples.startsWithContext());
      last = value;
      if (isChange && (!condition || value === true)) {
        onChange(samples.receiveTime(i));
      }
    }
  }
}

/** The closest change of any of the series `paths` after (or before) `from`. */
export function findStateChange(
  paths: readonly StateTransitionPath[],
  samples: readonly SamplesByPath[],
  from: Time,
  direction: "forward" | "backward",
): Time | undefined {
  const sign = direction === "forward" ? 1 : -1;
  let closest: Time | undefined;
  const onChange = (time: Time) => {
    if (sign * compare(time, from) > 0 && (!closest || sign * compare(time, closest) < 0)) {
      closest = time;
    }
  };
  for (const path of paths) {
    const blocks = samples.flatMap((byPath) => byPath[path.value]?.changes() ?? []);
    const { arrayExpansion = "none" } = path;
    if (arrayExpansion === "none") {
      forEachChange(path, blocks, undefined, onChange);
      continue;
    }
    for (const { key } of collectArrayRows(blocks, arrayExpansion)) {
      forEachChange(path, blocks, makeSelectRow(arrayExpansion, key), onChange);
    }
  }
  return closest;
}
