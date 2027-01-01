// SPDX-License-Identifier: MPL-2.0

import { constantPathValues, parseConstantPath } from "@digitalis/message-path";
import { fillInGlobalVariablesInPath } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";

import { getChartValue } from "./datum";

/** The number that a path without a topic gives, such as the value of a reference line, if it does */
export function constantPathNumber(
  path: string,
  globalVariables: GlobalVariables,
): number | undefined {
  // Also texts like `+5`, which older layouts can have
  const number = path.trim() === "" ? NaN : Number(path);
  if (Number.isFinite(number)) {
    return number;
  }
  const parsed = parseConstantPath(path.trim());
  const values = parsed
    ? constantPathValues(fillInGlobalVariablesInPath(parsed, globalVariables))
    : [];
  const value = values.length === 1 ? getChartValue(values[0]) : undefined;
  return value != undefined && Number.isFinite(value) ? value : undefined;
}
