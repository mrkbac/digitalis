// SPDX-License-Identifier: MPL-2.0

// Apart from expression.ts, as the layout needs this to start and not the colors

import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";

/**
 * The variable at the start of `text`, which follows a `$`. Names may hold a "-" as in message
 * paths, so in `$a-1` the longest name that exists is meant: `a-1`, else `a`.
 */
export function variableNameAt(text: string, variables: GlobalVariables): string {
  const longest = /^[\w-]*/.exec(text)![0];
  let name = longest;
  while (!Object.hasOwn(variables, name)) {
    const dash = name.lastIndexOf("-");
    if (dash < 0) {
      return /^\w*/.exec(text)![0];
    }
    name = name.slice(0, dash);
  }
  return name;
}

/** `expression` after the variable `from` got the name `to`. */
export function renameInExpression(
  expression: string,
  { from, to }: { from: string; to: string },
  variables: GlobalVariables,
): string {
  const renamed = { ...variables, [to]: variables[from] };
  delete renamed[from];
  return expression.replace(/\$([\w-]+)/g, (match, word: string) => {
    const name = variableNameAt(word, variables);
    if (!Object.hasOwn(variables, name)) {
      return match;
    }
    const newName = name === from ? to : name;
    const rest = word.slice(name.length);
    // The space keeps `$a-1` a subtraction when there is a variable `a-1` now
    const isSame = variableNameAt(`${newName}${rest}`, renamed) === newName;
    return `$${newName}${isSame ? "" : " "}${rest}`;
  });
}
