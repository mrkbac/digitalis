// SPDX-License-Identifier: MPL-2.0

import {
  filterComparisons,
  filterModifiers,
  mapFilterComparisons,
  type MessagePathFilter,
  type MessagePathProblem,
} from "@digitalis/message-path";

import { parsePointFilter } from "./parsePointFilter";

/** A field that a point cloud doesn't have but that follows from the ones it has */
export type ComputedPointField = {
  /** Without a name of its own, what it is, like `@norm` */
  name: string;
  hasOwnName: boolean;
  /** Its `path` and `modifiers` give the number, like those of a filter that compares it */
  number: MessagePathFilter;
};

type Problem = { message: string };

/** The definitions in a text; a name or the expression can be missing */
function readDefinitions(text: string): { ownName?: string; name: string; expression: string }[] {
  return text
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => {
      const [, ownName, expression] = /^([A-Za-z_]\w*)\s*=(?!=)\s*(.*)$/s.exec(part) ?? [];
      return { ownName, name: ownName ?? part, expression: expression ?? part };
    });
}

/** What the field `name` is called after `before` was edited to `after`, also while typing */
export function followComputedPointField(name: string, before: string, after: string): string {
  const [old, next] = [before, after].map((text) => readDefinitions(text).map((each) => each.name));
  const index = old!.indexOf(name);
  return index >= 0 && old!.length === next!.length && !next!.includes(name) ? next![index]! : name;
}

/**
 * The fields in a text like `@norm; height = z.@add(1.8)`, written like the left side of a filter,
 * with or without a name. A field can use the named ones before it. The ones without a problem are
 * there in any case.
 */
export function parseComputedPointFields(
  text: string,
  /** The fields of the cloud; undefined while they are not known */
  fields?: readonly string[],
): { computed: readonly ComputedPointField[]; problem?: Problem } {
  const computed: ComputedPointField[] = [];
  let problem: Problem | undefined;
  for (const { ownName, name, expression } of readDefinitions(text)) {
    const hasOwnName = ownName != undefined;
    if (expression === "") {
      problem ??= { message: `Write what ${name} is, like ${name} = @norm` };
    } else if (fields?.includes(name) === true || computed.some((other) => other.name === name)) {
      problem ??= { message: `There is already a field ${name}` };
    } else {
      const parsed = parseNumber(expression, fields, computed);
      if ("problem" in parsed) {
        const { message } = parsed.problem;
        problem ??= { message: hasOwnName ? `${name}: ${message}` : message };
      } else {
        computed.push({ name, hasOwnName, number: parsed.number });
      }
    }
  }
  return { computed, problem };
}

function parseNumber(
  expression: string,
  fields: readonly string[] | undefined,
  computed: readonly ComputedPointField[],
): { number: MessagePathFilter } | { problem: Problem } {
  const parsed = parseComputedPointFilter(`{${expression}==0}`, fields, computed);
  if (parsed.problem) {
    return { problem: parsed.problem };
  }
  const [number] = parsed.filters;
  return number && parsed.filters.length === 1 && !number.logic && Number(number.value) === 0
    ? { number }
    : { problem: { message: "Write a field and its functions, like z.@abs or @norm" } };
}

/** Like `parsePointFilter`, for filters that can compare computed fields too */
export function parseComputedPointFilter(
  text: string,
  fields: readonly string[] | undefined,
  computed: readonly ComputedPointField[],
):
  | { filters: readonly MessagePathFilter[]; problem?: undefined }
  | { problem: MessagePathProblem } {
  const parsed = parsePointFilter(text, fields && [...fields, ...computed.map(({ name }) => name)]);
  if (parsed.problem || computed.length === 0) {
    return parsed;
  }
  const byName = new Map(computed.map(({ name, number }) => [name, number]));
  for (const comparison of parsed.filters.flatMap(filterComparisons)) {
    const args = filterModifiers(comparison).flatMap((modifier) => modifier.args);
    const inArgs = args.find((arg) => Array.isArray(arg) && byName.has(arg[0] as string));
    if (inArgs != undefined) {
      const message = `${(inArgs as string[])[0]!} is computed, so functions can't take it as an argument`;
      return { problem: { message } };
    }
  }
  return {
    filters: parsed.filters.map((filter) =>
      mapFilterComparisons(filter, (comparison) => {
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
      }),
    ),
  };
}
