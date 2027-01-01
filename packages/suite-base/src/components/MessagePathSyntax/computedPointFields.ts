// SPDX-License-Identifier: MPL-2.0

import {
  expressionPaths,
  fieldComparison,
  filterComparisons,
  filterOfExpression,
  filterToExpression,
  flatParts,
  mapExpression,
  mapFilterComparisons,
  mapPathFilters,
  type MessagePathExpression,
  type MessagePathFilter,
  type MessagePathProblem,
} from "@digitalis/message-path";

import { parsePointFilter, pointFilterPrefix } from "./parsePointFilter";

/** A field that a point cloud doesn't have but that follows from the ones it has */
export type ComputedPointField = {
  /** Without a name of its own, what it is, like `@norm` */
  name: string;
  hasOwnName: boolean;
  /** Its `path` and `modifiers`, or its `expression`, give the number that a filter compares */
  number: MessagePathFilter;
};

type Definition = {
  ownName?: string;
  name: string;
  expression: string;
  /** Where the expression starts in the text */
  start: number;
};

/** The definitions in a text; a name or the expression can be missing */
export function readDefinitions(text: string): Definition[] {
  let at = 0;
  return text.split(";").flatMap((part) => {
    const from = at;
    at += part.length + 1;
    const [lead, ownName] = /^\s*(?:([A-Za-z_]\w*)\s*=(?!=)\s*)?/.exec(part)!;
    const expression = part.slice(lead.length).trimEnd();
    return ownName == undefined && expression === ""
      ? []
      : [{ ownName, name: ownName ?? expression, expression, start: from + lead.length }];
  });
}

/** What the field `name` is called after `before` was edited to `after`, also while typing */
export function followComputedPointField(name: string, before: string, after: string): string {
  const [old, next] = [before, after].map((text) => readDefinitions(text).map((each) => each.name));
  const index = old!.indexOf(name);
  return index >= 0 && old!.length === next!.length && !next!.includes(name) ? next![index]! : name;
}

/**
 * The fields in a text like `@norm; height = z + 1.8`, written like expressions in a filter, with or
 * without a name. A field can use the named ones before it. The ones without a problem are
 * there in any case.
 */
export function parseComputedPointFields(
  text: string,
  /** The fields of the cloud; undefined while they are not known */
  fields?: readonly string[],
  topic?: string,
): { computed: readonly ComputedPointField[]; problem?: MessagePathProblem } {
  const computed: ComputedPointField[] = [];
  let problem: MessagePathProblem | undefined;
  for (const { ownName, name, expression, start } of readDefinitions(text)) {
    const hasOwnName = ownName != undefined;
    const loc = { start, end: start + expression.length };
    if (expression === "") {
      problem ??= { message: `Write what ${name} is, like ${name} = .norm()` };
    } else if (fields?.includes(name) === true || computed.some((other) => other.name === name)) {
      problem ??= { message: `There is already a field ${name}`, loc };
    } else {
      const parsed = parseNumber(expression, fields, computed, topic);
      if ("problem" in parsed) {
        const { message, loc: inExpression, fix } = parsed.problem;
        problem ??= {
          message: hasOwnName ? `${name}: ${message}` : message,
          loc: inExpression
            ? { start: start + inExpression.start, end: start + inExpression.end }
            : loc,
          fix,
        };
      } else {
        computed.push({ name, hasOwnName, number: parsed.number });
      }
    }
  }
  return { computed, problem };
}

function parseNumber(
  text: string,
  fields: readonly string[] | undefined,
  computed: readonly ComputedPointField[],
  topic: string | undefined,
): { number: MessagePathFilter } | { problem: MessagePathProblem } {
  // Read as the left side of a comparison
  const lead = "{(";
  const parsed = parseComputedPointFilter(`${lead}${text})==0}`, fields, computed, topic);
  if (parsed.problem) {
    const { message, loc } = parsed.problem;
    const start = Math.max(0, (loc?.start ?? 0) - lead.length);
    const end = Math.min(text.length, (loc?.end ?? Infinity) - lead.length);
    return {
      problem:
        start < text.length
          ? { ...parsed.problem, loc: loc && { start, end: Math.max(start + 1, end) } }
          : {
              message: message.startsWith("Unexpected") ? "The end is missing" : message,
              loc: { start: text.trimEnd().length - 1, end: text.length },
            },
    };
  }
  const [filter] = parsed.filters;
  const comparison = filter?.expression;
  if (parsed.filters.length !== 1 || !filter || comparison?.kind !== "binary") {
    return { problem: { message: "Write a field and its functions, like z.abs() or .norm()" } };
  }
  // A field and its functions alone are faster to compute and to filter by
  const field = fieldComparison(comparison);
  return {
    number: field
      ? { ...field, operator: undefined, value: undefined }
      : filterOfExpression(comparison.left, filter),
  };
}

/** Like `parsePointFilter`, for filters that can compare computed fields too */
export function parseComputedPointFilter(
  text: string,
  fields: readonly string[] | undefined,
  computed: readonly ComputedPointField[],
  topic?: string,
):
  | { filters: readonly MessagePathFilter[]; problem?: undefined }
  | { problem: MessagePathProblem } {
  const names = computed.map(({ name }) => name);
  const parsed = parsePointFilter(text, fields && [...fields, ...names], topic);
  if (parsed.problem || computed.length === 0) {
    return parsed;
  }
  const byName = new Map(computed.map(({ name, number }) => [name, number]));
  const problem = parsed.filters
    .map((filter) => computedUseProblem(filterToExpression(filter), byName))
    .find((each) => each != undefined);
  const lead = pointFilterPrefix(topic).length;
  const loc = problem?.loc && { start: problem.loc.start - lead, end: problem.loc.end - lead };
  return problem
    ? { problem: { ...problem, loc } }
    : { filters: parsed.filters.map((filter) => withComputedFields(filter, byName)) };
}

type NumberByName = ReadonlyMap<string, MessagePathFilter>;

/** Where a computed field is used that can only be a field of the cloud */
function computedUseProblem(
  expression: MessagePathExpression,
  byName: NumberByName,
): MessagePathProblem | undefined {
  for (const part of flatParts({ messagePath: [{ type: "expression", expression, repr: "" }] })) {
    const args = part.type === "modifier" ? part.args : [];
    const inArgs = args.find((arg) => Array.isArray(arg) && byName.has(arg[0] as string));
    if (inArgs != undefined) {
      const message = `${(inArgs as string[])[0]!} is computed, so functions can't take it as an argument`;
      return { message, loc: part.loc };
    }
  }
  for (const { messagePath } of expressionPaths(expression)) {
    for (const part of messagePath) {
      const inner =
        part.type === "filter" ? computedUseProblem(filterToExpression(part), byName) : undefined;
      if (inner) {
        return inner;
      }
    }
    const field = messagePath.find((part) => part.type === "name" && byName.has(part.name));
    const isExpression = field?.type === "name" && byName.get(field.name)?.expression != undefined;
    const hasFilter = messagePath.some((part) => part.type === "filter");
    const slice = messagePath.find((part) => part.type === "slice");
    const isPart = slice != undefined && (slice.start !== 0 || slice.end !== Infinity);
    if (isExpression && (hasFilter || isPart)) {
      const message = `${field.name} is computed, so it can't be read from only some of the points`;
      return { message, loc: field.loc };
    }
  }
  return undefined;
}

/** `filter` with what is behind the computed fields in place of their names */
function withComputedFields(filter: MessagePathFilter, byName: NumberByName): MessagePathFilter {
  const numbers = filterComparisons(filter).map(({ path }) => byName.get(path[0] ?? ""));
  if (!filter.expression && !numbers.some((number) => number?.expression)) {
    return mapFilterComparisons(filter, (comparison) => {
      const number = byName.get(comparison.path[0] ?? "");
      if (!number) {
        return comparison;
      }
      const modifiers = [...(number.modifiers ?? []), ...(comparison.modifiers ?? [])];
      return {
        ...comparison,
        path: number.path,
        modifiers: modifiers.length > 0 ? modifiers : undefined,
      };
    });
  }
  const withInner = mapPathFilters(filterToExpression(filter), (inner) =>
    withComputedFields(inner, byName),
  );
  const expression = mapExpression(withInner, (node) => {
    if (node.kind !== "path") {
      return node;
    }
    const at = node.messagePath.findIndex((part) => part.type === "name" && byName.has(part.name));
    const field = node.messagePath[at];
    const number = field?.type === "name" ? byName.get(field.name) : undefined;
    if (!number) {
      return node;
    }
    const rest = node.messagePath.slice(at + 1);
    if (!number.expression) {
      const { messagePath } = filterToExpression(number) as typeof node;
      return {
        ...node,
        messagePath: [...node.messagePath.slice(0, at), ...messagePath, ...rest],
      };
    }
    const modifiers = rest.filter((part) => part.type === "modifier");
    return modifiers.length === 0
      ? number.expression
      : { kind: "modified", expression: number.expression, modifiers, end: 0 };
  });
  return filterOfExpression(expression, filter);
}
