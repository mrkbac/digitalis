// SPDX-License-Identifier: MPL-2.0

import {
  filterComparisons,
  messagePathSyntaxError,
  parseMessagePath,
  FLOAT64_STRUCTURE,
  MessagePathFilter,
  MessagePathProblem,
  MessagePathStructureItem,
} from "@digitalis/message-path";

import { partProblemText } from "./expressionInput";
import { traversalProblem, traverseStructure } from "./messagePathsForDatatype";

// A point filter is the filters of a message path without the path, like `{intensity>10}{z<2}`. It
// is read as this path with them at the end, so both always mean the same.
const PATH = "/cloud.points[:]";

/** The filters written in `text`, or what is wrong with it */
export function parsePointFilter(
  text: string,
  /** The fields a point has; undefined while that is not known */
  fields?: readonly string[],
):
  | { filters: readonly MessagePathFilter[]; problem?: undefined }
  | { problem: MessagePathProblem } {
  const inText = (problem: MessagePathProblem): { problem: MessagePathProblem } => ({
    problem: {
      ...problem,
      // Columns would count from the start of the path; the mark shows where it is
      message: problem.message.replace(/ at column \d+$/, ""),
      loc: problem.loc && {
        start: Math.max(0, problem.loc.start - PATH.length),
        end: Math.max(1, problem.loc.end - PATH.length),
      },
    },
  });
  const path = parseMessagePath(PATH + text);
  if (!path) {
    return inText(messagePathSyntaxError(PATH + text) ?? { message: "Not a filter" });
  }
  const parts = path.messagePath.slice(2);
  const filters = parts.filter((part) => part.type === "filter");
  if (filters.length < parts.length || path.modifier != undefined || path.messagePath.length < 2) {
    const loc = parts.find((part) => part.type !== "filter")?.loc ?? path.modifierLoc;
    return inText({ message: "Only filters fit here, like {intensity>10}", loc });
  }
  for (const filter of filters) {
    const names = filterComparisons(filter).find(({ isEnum }) => isEnum === true);
    if (names) {
      const name = names.value as string;
      const end = names.valueLoc + name.length;
      const message = `Compare with a number or a $variable, not ${name}`;
      return inText({ message, loc: { start: names.valueLoc, end } });
    }
  }
  const point: MessagePathStructureItem = {
    structureType: "message",
    datatype: "",
    ...(fields == undefined && { isOpen: true }),
    // Until its fields are known, a point has at least a position
    nextByName: Object.fromEntries(
      (fields ?? ["x", "y", "z"]).map((name) => [name, FLOAT64_STRUCTURE]),
    ),
  };
  const traversal = traverseStructure(point, filters);
  const misfit = traversal.msgPathPart;
  if (!traversal.valid && misfit && misfit.type !== "expression") {
    const problem = traversalProblem({ messagePath: filters }, traversal, point, {
      streamModifiers: false,
      noArithmetic: true,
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
