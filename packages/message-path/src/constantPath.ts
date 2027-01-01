// SPDX-License-Identifier: MPL-2.0

import { messagePathValues } from "./expression";
import { parseMessagePath } from "./parseMessagePath";
import { MessagePath } from "./types";

/** Whether a path reads no topic: a value like `2 * 4`, `null` or `$limit`, the same at all times */
export function isConstantPath(path: Pick<MessagePath, "topicName">): boolean {
  return path.topicName === "";
}

/** `path` parsed, if it reads no topic */
export function parseConstantPath(path: string): MessagePath | undefined {
  const parsed = parseMessagePath(path);
  return parsed && isConstantPath(parsed) ? parsed : undefined;
}

/** The values of a path that reads no topic; global variables must be filled in */
export function constantPathValues(
  path: Pick<MessagePath, "topicName" | "messagePath">,
): unknown[] {
  const [first, ...rest] = path.messagePath;
  // Shown as null, where a field that is null has no value to calculate with
  return rest.length === 0 &&
    first?.type === "expression" &&
    first.expression.kind === "literal" &&
    first.expression.value === null // eslint-disable-line @digitalis/strict-equality
    ? [null]
    : messagePathValues(path, undefined);
}
