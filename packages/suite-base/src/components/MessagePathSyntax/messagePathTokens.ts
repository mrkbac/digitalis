// SPDX-License-Identifier: MPL-2.0

import { readDefinitions } from "./computedPointFields";

export type MessagePathTokenKind =
  | "topic"
  | "field"
  | "literal"
  | "keyword"
  | "variable"
  | "modifier"
  | "punctuation"
  | "text";

export type MessagePathToken = {
  kind: MessagePathTokenKind;
  text: string;
  /** Offset in the path */
  start: number;
};

const DOUBLE_QUOTED = String.raw`"(?:[^"\\]|\\.)*"`;
const BACKTICKED = "`(?:[^`]|``)*`";

const SPACE = / +/y;
const STRING = new RegExp(String.raw`${DOUBLE_QUOTED}|'(?:[^'\\]|\\.)*'`, "y");
// A double-quoted name is a topic only with a field after it; otherwise it is a string
const QUOTED_TOPIC = new RegExp(String.raw`${DOUBLE_QUOTED}(?=[.{])|${BACKTICKED}`, "y");
const TOPIC = /(?:[a-zA-Z0-9_][a-zA-Z0-9_-]*)?(?:\/[a-zA-Z0-9_-]*)+|[a-zA-Z_][a-zA-Z0-9_-]*/y;
const ABSOLUTE_TOPIC = /\/[a-zA-Z0-9_/-]+/y;
const NUMBER = /-?(?:0[xXbBoO][\da-fA-F_]+|(?:\d[\d_]*)?\.?\d[\d_]*(?:[eE][+-]?\d+)?)(?![\w/])/y;
const FIELD = new RegExp(String.raw`\.(?:${DOUBLE_QUOTED}|${BACKTICKED}|[a-zA-Z0-9_-]*)`, "y");
const WORD = /[a-zA-Z_][a-zA-Z0-9_-]*/y;
const VARIABLE = /\$[a-zA-Z0-9_-]*/y;
const MODIFIER = /\.@[a-zA-Z0-9_-]*|\.[a-zA-Z0-9_-]+(?=\()/y;
/** A function around its values, like `hypot(x, y)` */
const CALL = /[a-zA-Z_][a-zA-Z0-9_-]*(?=\()/y;
// In a filter a function can also come first: `{@norm<2}`
const FILTER_MODIFIER = /\.?@[a-zA-Z0-9_-]*|\.[a-zA-Z0-9_-]+(?=\()/y;
const COMPARISON = /[=!<>]+/y;
const OPERATOR = /[=!<>+*/%-]+/y;

const isKeyword = (word: string) => /^(?:and|or|not|true|false|null)$/i.test(word);

/**
 * Splits a message path or expression into tokens for syntax colors. It never fails: together the
 * tokens are always exactly `path`, also while the path is half typed.
 */
export function messagePathTokens(path: string): MessagePathToken[] {
  const tokens: MessagePathToken[] = [];
  let pos = 0;
  const push = (kind: MessagePathTokenKind, text: string) => {
    if (text !== "") {
      tokens.push({ kind, text, start: pos });
      pos += text.length;
    }
  };
  const take = (kind: MessagePathTokenKind, pattern: RegExp): boolean => {
    pattern.lastIndex = pos;
    const text = pattern.exec(path)?.[0] ?? "";
    push(kind, text);
    return text !== "";
  };
  const wordAt = (): string => {
    WORD.lastIndex = pos;
    return WORD.exec(path)?.[0] ?? "";
  };

  // Open brackets: "{" filter, "[" slice, "(" group, "@" modifier arguments
  const open: string[] = [];
  let expectsOperand = true;
  // In a filter, whether a comparison came before: `mode==AUTO`
  let expectsValue = false;

  while (pos < path.length) {
    const char = path[pos]!;
    const context = open.at(-1);
    const isInFilter = open.includes("{");
    if (take("text", SPACE)) {
      continue;
    }
    if (char === "{" || char === "[" || char === "(") {
      const before = tokens.at(-1);
      const isArguments: boolean =
        char === "(" && before?.kind === "modifier" && before.text.startsWith(".");
      // Values in a list, not an index
      const isList: boolean = char === "[" && expectsOperand && !isInFilter;
      open.push(isArguments ? "@" : isList ? "(" : char);
      push("punctuation", char);
      expectsOperand = char === "(" || isList;
      expectsValue = false;
    } else if (char === "}" || char === "]" || char === ")") {
      open.pop();
      push("punctuation", char);
      expectsOperand = false;
    } else if (isInFilter || context === "[") {
      const word = wordAt();
      if (isKeyword(word)) {
        push("keyword", word);
        expectsValue = false;
      } else if (take("modifier", CALL)) {
        expectsValue = false;
      } else if (take("topic", ABSOLUTE_TOPIC)) {
        expectsValue = false;
      } else if (take(expectsValue ? "literal" : "field", WORD)) {
        expectsValue = false;
      } else if (take("punctuation", COMPARISON)) {
        expectsValue = true;
      } else if (
        !take("literal", STRING) &&
        !take("literal", NUMBER) &&
        !take("variable", VARIABLE) &&
        !take("modifier", FILTER_MODIFIER) &&
        !take("field", FIELD)
      ) {
        push("punctuation", char);
      }
    } else if (expectsOperand) {
      const word = wordAt();
      if (isKeyword(word) && path[pos + word.length] !== "/") {
        push("keyword", word);
        expectsOperand = word.toLowerCase() === "not";
      } else if (take("modifier", CALL)) {
        // Its values follow
      } else if (context === "@" && take("field", WORD)) {
        // A modifier argument without a slash is a field of the value
        expectsOperand = false;
      } else if (
        take("topic", QUOTED_TOPIC) ||
        take("literal", STRING) ||
        take("literal", NUMBER) ||
        take("variable", VARIABLE) ||
        take("topic", TOPIC)
      ) {
        expectsOperand = false;
      } else {
        push("punctuation", char);
      }
    } else if (take("modifier", MODIFIER)) {
      // Its arguments may follow
    } else if (char === "." && pos + 1 < path.length) {
      take("field", FIELD);
    } else if (char === ",") {
      push("punctuation", char);
      expectsOperand = true;
    } else if (take("punctuation", OPERATOR)) {
      expectsOperand = true;
    } else {
      const word = wordAt();
      if (isKeyword(word)) {
        push("keyword", word);
        expectsOperand = true;
      } else {
        push("text", char);
      }
    }
  }
  return tokens;
}

/** The topic name a "topic" token stands for, without quotes. */
export function topicOfToken(text: string): string {
  if (text.startsWith("`")) {
    return text.slice(1, -1).replaceAll("``", "`");
  }
  return text.startsWith('"') ? text.slice(1, -1).replace(/\\(.)/g, "$1") : text;
}

/** Like `messagePathTokens`, for computed fields like `far = @norm; t - 1` */
export function computedFieldTokens(text: string): MessagePathToken[] {
  const tokens: MessagePathToken[] = [];
  let end = 0;
  const pushText = (to: number) => {
    if (to > end) {
      tokens.push({ kind: "text", text: text.slice(end, to), start: end });
    }
  };
  for (const { expression, start } of readDefinitions(text)) {
    pushText(start);
    // Written like in the braces of a filter
    for (const token of messagePathTokens(`{${expression}`).slice(1)) {
      tokens.push({ ...token, start: token.start - 1 + start });
    }
    end = start + expression.length;
  }
  pushText(text.length);
  return tokens;
}
