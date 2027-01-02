// SPDX-License-Identifier: MPL-2.0

import { toSec } from "@foxglove/rostime";

import {
  type MessagePath,
  type MessagePathPart,
  applyStreamModifier,
  expressionPaths,
  isCondition,
  newStreamState,
} from "@digitalis/message-path";
import type { MessagePathDataItem } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import type { MatchState } from "./findMatch";

const hasFilter = (parts: readonly MessagePathPart[]): boolean =>
  parts.some(
    (part) =>
      part.type === "filter" ||
      (part.type === "expression" &&
        expressionPaths(part.expression).some(({ messagePath }) => hasFilter(messagePath))),
  );

/**
 * Reads messages as a condition: true where a comparison (of any item) or a boolean is, or where
 * the filters of the path leave something. A path that is no condition has a value.
 */
export function createMatcher(
  path: MessagePath,
  getItems: (message: MessageEvent) => readonly MessagePathDataItem[] | undefined,
): (message: MessageEvent) => MatchState {
  const ofValue: MatchState = hasFilter(path.messagePath) ? "yes" : "value";
  if (path.modifier != undefined) {
    const state = newStreamState();
    const givesTruth = path.mathAfter != undefined && isCondition(path.mathAfter);
    return (message) => {
      const items = getItems(message);
      const value = items?.length === 1 ? items[0]!.value : undefined;
      const y = typeof value === "number" || typeof value === "bigint" ? Number(value) : NaN;
      const out = [NaN];
      applyStreamModifier(state, path, [toSec(message.receiveTime)], [y], 0, 1, out);
      const result = out[0]!;
      if (Number.isNaN(result)) {
        return "no";
      }
      return givesTruth ? (result === 1 ? "yes" : "no") : "value";
    };
  }
  return (message) => {
    let state: MatchState = "no";
    for (const { value } of getItems(message) ?? []) {
      if (value === true) {
        return "yes";
      }
      if (typeof value !== "boolean" && value != undefined) {
        state = ofValue;
      }
    }
    return state;
  };
}
