// SPDX-License-Identifier: MPL-2.0

import {
  ARRAY_REDUCERS,
  FLOAT64_STRUCTURE,
  MessagePathStructureItem,
  modifierSuggestions,
} from "@digitalis/message-path";

import { readDefinitions } from "./computedPointFields";
import { filterLiteral } from "./stringifyRosPath";

export type PointFilterCompletions = {
  items: string[];
  /** The text that a picked item replaces */
  start: number;
  end: number;
  /** The items are functions, e.g. `abs` */
  isFunctions?: true;
};

const POINT_NUMBERS: MessagePathStructureItem = {
  structureType: "array",
  datatype: "",
  next: FLOAT64_STRUCTURE,
};

const TIME_FIELD = /^(t|time|timestamp|offset_time|time_offset)$/;

/** The same for computed fields like `far = @norm; t - t.@min` */
export function computedFieldCompletions(
  text: string,
  cursor: number,
  allFields: readonly string[],
  variables: readonly string[],
  frames?: readonly string[],
): PointFilterCompletions {
  if (text.trim() === "") {
    const has = (name: string) => allFields.includes(name);
    const time = allFields.find((name) => TIME_FIELD.test(name));
    const items = [
      ...(has("z") ? ["height = z + 1"] : []),
      ...(has("x") && has("y") ? ["distance = .norm()"] : []),
      ...(time != undefined ? [`after = ${time} - ${time}.min()`] : []),
    ];
    return { items, start: 0, end: text.length };
  }
  const definition = readDefinitions(text).findLast(({ start }) => start <= cursor);
  const from = text.lastIndexOf(";", cursor - 1) + 1;
  const isInName = readDefinitions(text.slice(from).split(";")[0]!).some(
    ({ ownName, start }) => ownName != undefined && cursor < from + start,
  );
  if (isInName) {
    return { items: [], start: cursor, end: cursor };
  }
  // Otherwise nothing is written there yet
  const { expression, start: at } =
    definition && definition.start >= from ? definition : { expression: "", start: cursor };
  const inFilter = pointFilterCompletions(
    `{${expression}}`,
    Math.min(cursor - at, expression.length) + 1,
    allFields,
    variables,
    frames,
  );
  return { ...inFilter, start: inFilter.start - 1 + at, end: inFilter.end - 1 + at };
}

/** What can stand where the cursor is in a point filter like `{intensity>10 and z<$top}` */
export function pointFilterCompletions(
  text: string,
  cursor: number,
  allFields: readonly string[],
  variables: readonly string[],
  /** The frames there are transforms for */
  frames: readonly string[] = [],
): PointFilterCompletions {
  // A filter can't name others, like `return.id`
  const fields = allFields.filter((name) => /^[\w-]+$/.test(name));
  const hasPosition = fields.includes("x") && fields.includes("y");
  if (text === "") {
    const examples = fields.map((name) => `{${name}>0}`);
    return { items: hasPosition ? [...examples, "{.norm()>1}"] : examples, start: 0, end: 0 };
  }
  const before = text.slice(0, cursor);
  const frame = /[.@]in\((["'])([^"']*)$/.exec(before);
  if (frame) {
    const [, quote, name] = frame;
    const rest = text.slice(cursor).split(quote!)[0]!;
    const isClosed = /^["']\s*\)/.test(text.slice(cursor + rest.length));
    return {
      items: frames.filter((each) => !each.includes(quote!)),
      start: cursor - name!.length,
      end: isClosed ? cursor + rest.length : cursor,
    };
  }
  const typed = /[\w-]*$/.exec(before)![0];
  const start = cursor - typed.length;
  const end = cursor + /^[\w-]*/.exec(text.slice(cursor))![0].length;
  const isInBraces = before.lastIndexOf("{") > before.lastIndexOf("}");
  const lead = before.slice(0, start);
  if (!isInBraces) {
    return { items: [], start, end };
  }
  const isInFrame = /[.@]in\([^()]*\)\.@?$/.test(lead);
  if (isInFrame && lead.endsWith(".")) {
    return { items: ["x", "y", "z"], start, end };
  }
  // `{x.` and `{x.@`, but not `{x>3.`
  const isOfField = /(?:(?<![\w.])[a-zA-Z_][\w-]*|\))\.@?$/.test(lead) && !isInFrame;
  if (lead.endsWith("@") || isOfField) {
    const point: MessagePathStructureItem = {
      structureType: "message",
      datatype: "",
      nextByName: Object.fromEntries(fields.map((name) => [name, FLOAT64_STRUCTURE])),
    };
    // Functions that need the message or several fields don't start a filter
    const known = frames.length > 0 ? frames : ["map"];
    const inFrames =
      hasPosition && !isInFrame
        ? known.flatMap((name) => {
            const quoted = filterLiteral(name);
            return quoted != undefined ? [`.in(${quoted})`] : [];
          })
        : [];
    const items = modifierSuggestions(isOfField ? FLOAT64_STRUCTURE : point, {
      streamModifiers: false,
    });
    if (isOfField) {
      // Also functions of the numbers of all points
      const ofAll = /\)\.@?$/.test(lead)
        ? modifierSuggestions(POINT_NUMBERS, { streamModifiers: false })
        : ARRAY_REDUCERS.map((name) => `${name}()`);
      return {
        items: [...new Set([...items, ...ofAll])].filter((item) => !item.startsWith("max_age")),
        // Functions are written without the old `@`
        start: start - (lead.endsWith("@") ? 1 : 0),
        end,
        isFunctions: true,
      };
    }
    return {
      items: isInFrame ? ["norm()"] : [...(hasPosition ? [".norm()"] : []), ...inFrames],
      start: start - 1,
      end,
      isFunctions: true,
    };
  }
  if (/[=!<>]\s*\$?$/.test(lead)) {
    const from = lead.endsWith("$") ? start - 1 : start;
    // Another field too, once it is not the start of a number
    const names = lead.endsWith("$") || typed === "" ? [] : fields;
    return { items: [...variables.map((name) => `$${name}`), ...names], start: from, end };
  }
  // A new comparison starts here, not the rest of a number or an operator
  const startsComparison = /(?:[{(]|\b(?:and|or|not) | (?:\*\*|[*/%+-]) )\s*$/.test(lead);
  const isComplete = fields.includes(typed);
  return {
    items: startsComparison && !isComplete ? [...fields, ...(hasPosition ? [".norm()"] : [])] : [],
    start,
    end,
  };
}
