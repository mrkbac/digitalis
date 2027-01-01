// SPDX-License-Identifier: MPL-2.0

import {
  IN_FRAME,
  isBareField,
  isTest,
  MessagePathModifier,
  MessagePathPart,
  MessagePathStructureItem,
  modifierDocs,
  modifierFrame,
} from "@digitalis/message-path";

/** Whether a filter compares nothing yet, like `{}` or `{x - 1}`. */
export function isUnfinishedFilter(part: MessagePathPart): boolean {
  return (
    part.type === "filter" &&
    part.operator == undefined &&
    part.logic == undefined &&
    !(part.expression ? isTest(part.expression) : isBareField(part))
  );
}

const isVariable = (arg: MessagePathModifier["args"][number]) =>
  typeof arg === "object" && "variableName" in arg;

/** What is missing after `.@` or `.@mul` */
export function unfinishedModifierText({
  name,
  args,
  repr,
}: MessagePathModifier): string | undefined {
  if (repr === "") {
    return "Pick a function";
  }
  if (name === IN_FRAME) {
    return modifierFrame({ name, args }) == undefined && !args.some(isVariable)
      ? '.in() needs the name of a frame in quotes, like .in("map")'
      : ".in() needs a position or a pose, in a message with a frame";
  }
  const examples = modifierDocs(name)?.suggest ?? [];
  return (repr === name || repr === `${name}()`) &&
    examples.length > 0 &&
    examples.every((example) => !example.endsWith("()"))
    ? `.${name}() needs a value, like .${examples[0]}`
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
        `${part.isCall ? "." : ".@"}${part.repr} is unknown${item ? " or does not fit this field" : ""}`
      );
  }
}
