// SPDX-License-Identifier: MPL-2.0

import {
  IN_FRAME,
  isCondition,
  MessagePathModifier,
  MessagePathPart,
  MessagePathStructureItem,
  modifierDocs,
} from "@digitalis/message-path";

/** Whether a filter compares nothing yet, like `{}` or `{key}`. */
export function isUnfinishedFilter(part: MessagePathPart): boolean {
  return (
    part.type === "filter" &&
    part.operator == undefined &&
    part.logic == undefined &&
    (part.expression == undefined || !isCondition(part.expression))
  );
}

/** What is missing after `.@` or `.@mul` */
export function unfinishedModifierText({ name, repr }: MessagePathModifier): string | undefined {
  if (repr === "") {
    return "Pick a function";
  }
  if (name === IN_FRAME) {
    return "@in works only in the Filter and Computed fields of a point cloud in the 3D panel for now";
  }
  const examples = modifierDocs(name)?.suggest ?? [];
  return repr === name && examples.length > 0 && examples.every((example) => example.includes("("))
    ? `.@${name} needs a value, like .@${examples[0]}`
    : undefined;
}

/** Why `part` does not fit `item`, or why no item fits it if that is undefined. */
export function partProblemText(
  part: Exclude<MessagePathPart, { type: "expression" }>,
  item?: MessagePathStructureItem,
): string {
  switch (part.type) {
    case "name":
      return part.repr === ""
        ? "Pick a field"
        : item?.structureType === "array"
          ? `Pick an element before .${part.repr}, like [0] or [:]`
          : `No such field: .${part.repr}`;
    case "slice":
      return "Only arrays can be indexed with [ ]";
    case "filter":
      return isUnfinishedFilter(part)
        ? `The filter {${part.repr}} is not finished`
        : `The filter {${part.repr}} does not fit this field`;
    case "modifier":
      return (
        unfinishedModifierText(part) ??
        `.@${part.repr} is unknown${item ? " or does not fit this field" : ""}`
      );
  }
}
