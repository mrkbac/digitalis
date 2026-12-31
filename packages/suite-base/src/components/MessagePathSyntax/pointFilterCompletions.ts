// SPDX-License-Identifier: MPL-2.0

import {
  FLOAT64_STRUCTURE,
  MessagePathStructureItem,
  modifierSuggestions,
} from "@digitalis/message-path";

import { filterLiteral } from "./stringifyRosPath";

export type PointFilterCompletions = {
  items: string[];
  /** The text that a picked item replaces */
  start: number;
  end: number;
  /** The items are functions, e.g. `abs` */
  isFunctions?: true;
};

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
    return { items: hasPosition ? [...examples, "{@norm>1}"] : examples, start: 0, end: 0 };
  }
  const before = text.slice(0, cursor);
  const frame = /@in\((["'])([^"']*)$/.exec(before);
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
  const isInFrame = /@in\([^()]*\)\.@?$/.test(lead);
  if (isInFrame && lead.endsWith(".")) {
    return { items: ["x", "y", "z"], start, end };
  }
  if (lead.endsWith("@")) {
    const point: MessagePathStructureItem = {
      structureType: "message",
      datatype: "",
      nextByName: Object.fromEntries(fields.map((name) => [name, FLOAT64_STRUCTURE])),
    };
    // Functions that need the message or several fields don't start a filter
    const isOfField = lead.endsWith(".@") && !isInFrame;
    const known = frames.length > 0 ? frames : ["map"];
    const inFrames =
      hasPosition && !isInFrame
        ? known.flatMap((name) => {
            const quoted = filterLiteral(name);
            return quoted != undefined ? [`in(${quoted})`] : [];
          })
        : [];
    const items = modifierSuggestions(isOfField ? FLOAT64_STRUCTURE : point, {
      streamModifiers: false,
    });
    return {
      items: isOfField
        ? items.filter((item) => !item.startsWith("max_age"))
        : [...items.filter((name) => name === "norm"), ...inFrames],
      start,
      end,
      isFunctions: true,
    };
  }
  if (/[=!<>]\s*\$?$/.test(lead)) {
    const from = lead.endsWith("$") ? start - 1 : start;
    return { items: variables.map((name) => `$${name}`), start: from, end };
  }
  // A new comparison starts here, not the rest of a number or an operator
  const startsComparison = /(?:[{(]|\b(?:and|or|not) )\s*$/.test(lead);
  const isComplete = fields.includes(typed);
  return {
    items: startsComparison && !isComplete ? [...fields, ...(hasPosition ? ["@norm"] : [])] : [],
    start,
    end,
  };
}
