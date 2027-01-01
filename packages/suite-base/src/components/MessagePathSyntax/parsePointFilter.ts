// SPDX-License-Identifier: MPL-2.0

import {
  filterComparisons,
  filterOfExpression,
  filterToExpression,
  IN_FRAME,
  mapPathFilters,
  messagePathSyntaxError,
  parseMessagePath,
  FLOAT64_STRUCTURE,
  pointComparisons,
  quoteTopicNameIfNeeded,
  MessagePathFilter,
  MessagePathProblem,
  MessagePathStructureItem,
} from "@digitalis/message-path";

import { traversalProblem, traverseStructure } from "./messagePathsForDatatype";
import { partProblemText } from "./partProblemText";

// A point filter is the filters of a message path without the path, like `{intensity>10}{z<2}`. It
// is read as a path to all points with them at the end, so both always mean the same.

/** What is wrong with a comparison in another frame, like `{@in("map").z<3}` */
function frameProblem({
  path,
  modifiers: [first, next] = [],
}: MessagePathFilter): MessagePathProblem | undefined {
  if (path.length > 0 || first?.type !== "modifier" || first.name !== IN_FRAME) {
    return undefined;
  }
  const { args, loc } = first;
  const [frame] = args;
  const isFrame = typeof frame === "object" && ("text" in frame || "variableName" in frame);
  if (!isFrame || args.length !== 1) {
    const name = Array.isArray(frame) && args.length === 1 ? frame.join(".") : undefined;
    return {
      message: '.in() needs the name of a frame in quotes, like .in("map")',
      loc,
      fix: name != undefined ? `.in("${name}")` : undefined,
    };
  }
  if (!next || (next.type === "name" && !["x", "y", "z"].includes(next.name))) {
    return {
      message: `.${first.repr} is a position: add .x, .y, .z or .norm()`,
      loc: next?.loc ?? loc,
    };
  }
  return undefined;
}

/** `{x>y}` compares two fields, because points have no named constants; undefined `fields`: unknown */
function withFieldNames(
  filter: MessagePathFilter,
  fields: readonly string[] | undefined,
): MessagePathFilter {
  const hasFields = filterComparisons(filter).some(
    ({ isEnum, value }) => isEnum === true && fields?.includes(value as string) !== false,
  );
  const expression = hasFields ? filterToExpression(filter) : filter.expression;
  return expression
    ? filterOfExpression(
        mapPathFilters(expression, (inner) => withFieldNames(inner, fields)),
        filter,
      )
    : filter;
}

/** What `parsePointFilter` reads before the filters; locations are without it */
export function pointFilterPrefix(topic = "/cloud"): string {
  return `${quoteTopicNameIfNeeded(topic)}.points[:]`;
}

/** The filters written in `text`, or what is wrong with it */
export function parsePointFilter(
  text: string,
  /** The fields a point has; undefined while that is not known */
  fields?: readonly string[],
  /** The topic of the cloud, which can be named like in any path */
  topic?: string,
):
  | { filters: readonly MessagePathFilter[]; problem?: undefined }
  | { problem: MessagePathProblem } {
  const prefix = pointFilterPrefix(topic);
  const inText = (problem: MessagePathProblem): { problem: MessagePathProblem } => ({
    problem: {
      ...problem,
      // Columns would count from the start of the path; the mark shows where it is
      message: problem.message.replace(/ at column \d+$/, ""),
      loc: problem.loc && {
        start: Math.max(0, problem.loc.start - prefix.length),
        end: Math.max(1, problem.loc.end - prefix.length),
      },
    },
  });
  const path = parseMessagePath(prefix + text);
  if (!path) {
    return inText(messagePathSyntaxError(prefix + text) ?? { message: "Not a filter" });
  }
  const parts = path.messagePath.slice(2);
  const filters = parts
    .filter((part) => part.type === "filter")
    .map((filter) => withFieldNames(filter, fields));
  if (filters.length < parts.length || path.modifier != undefined || path.messagePath.length < 2) {
    const loc = parts.find((part) => part.type !== "filter")?.loc ?? path.modifierLoc;
    return inText({ message: "Only filters fit here, like {intensity>10}", loc });
  }
  for (const filter of filters) {
    const names = pointComparisons(filter).find(({ isEnum }) => isEnum === true);
    if (names) {
      const name = names.value as string;
      const end = names.valueLoc + name.length;
      const message = `Compare with a number, a $variable or a field, not ${name}`;
      return inText({ message, loc: { start: names.valueLoc, end } });
    }
  }
  const point: MessagePathStructureItem = {
    structureType: "message",
    datatype: "",
    isInFrame: true,
    ...(fields == undefined && { isOpen: true }),
    // Until its fields are known, a point has at least a position
    nextByName: Object.fromEntries(
      (fields ?? ["x", "y", "z"]).map((name) => [name, FLOAT64_STRUCTURE]),
    ),
  };
  for (const comparison of filters.flatMap(pointComparisons)) {
    const problem = frameProblem(comparison);
    if (problem) {
      return inText(problem);
    }
  }
  const traversal = traverseStructure(point, filters);
  const misfit = traversal.msgPathPart;
  if (!traversal.valid && misfit && misfit.type !== "expression") {
    const problem = traversalProblem({ messagePath: filters }, traversal, point, {
      streamModifiers: false,
    });
    const unknown = filterComparisons(misfit as MessagePathFilter).find(
      ({ path: [name] }) => name != undefined && fields?.includes(name) === false,
    );
    const message = unknown
      ? `No such field: ${unknown.path.join(".")}`
      : partProblemText(misfit, point);
    return inText({ message, ...problem });
  }
  return { filters };
}
