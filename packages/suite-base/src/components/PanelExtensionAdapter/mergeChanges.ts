// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

/**
 * Apply what changed from `before` to `after` to `latest`, which may have changed as well. Fields of
 * nested objects are merged one by one; anything else, such as an array, is replaced as a whole.
 */
export function mergeChanges(before: unknown, after: unknown, latest: unknown): unknown {
  if (_.isEqual(before, after)) {
    return latest;
  }
  if (!_.isPlainObject(before) || !_.isPlainObject(after) || !_.isPlainObject(latest)) {
    return after;
  }
  const [from, to] = [before as Record<string, unknown>, after as Record<string, unknown>];
  const merged = { ...(latest as Record<string, unknown>) };
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (!Object.hasOwn(to, key)) {
      delete merged[key];
    } else if (!Object.hasOwn(from, key) || !_.isEqual(from[key], to[key])) {
      merged[key] = mergeChanges(from[key], to[key], merged[key]);
    }
  }
  return merged;
}
