// @ts-nocheck
// Generated automatically by nearley, version 2.20.1
// http://github.com/Hardmath123/nearley
// Bypasses TS6133. Allow declared but unused functions.
// @ts-ignore
function id(d: any[]): any {
  return d[0];
}

const ESCAPES: Record<string, string> = {
  "\\": "\\",
  '"': '"',
  "'": "'",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

// `_` may only separate digits: `0x_1` and `0x1_` are invalid.
function radixInteger(prefix: string, digits: string, reject: object): bigint | object {
  return digits.endsWith("_") || digits.includes("__")
    ? reject
    : BigInt(prefix + digits.replace(/_/g, ""));
}

// Words that are never a bare field or enum name in filters, nor a topic in expressions.
const KEYWORDS = ["true", "false", "null", "and", "or", "not"];

// A filter combining `operands` with `not`, `and` or `or`; `repr` is its exact source text.
function logicFilter(op: string, operands: object[], repr: string, loc: number) {
  return { type: "filter", path: [], nameLoc: loc, valueLoc: loc, repr, logic: { op, operands } };
}

interface NearleyToken {
  value: any;
  [key: string]: any;
}

interface NearleyLexer {
  reset: (chunk: string, info: any) => void;
  next: () => NearleyToken | undefined;
  save: () => any;
  formatError: (token: never) => string;
  has: (tokenType: string) => boolean;
}

interface NearleyRule {
  name: string;
  symbols: NearleySymbol[];
  postprocess?: (d: any[], loc?: number, reject?: {}) => any;
}

type NearleySymbol = string | { literal: any } | { test: (token: any) => boolean };

interface Grammar {
  Lexer: NearleyLexer | undefined;
  ParserRules: NearleyRule[];
  ParserStart: string;
}

const grammar: Grammar = {
  Lexer: undefined,
  ParserRules: [
    { name: "main$ebnf$1", symbols: ["messagePath"], postprocess: id },
    { name: "main$ebnf$1", symbols: [], postprocess: () => null },
    {
      name: "main",
      symbols: ["topicName", "position", "main$ebnf$1"],
      postprocess: (d, start) => ({
        topicName: d[0].value,
        topicNameRepr: d[0].repr,
        topicLoc: { start, end: d[1] },
        messagePath: d[2] || [],
        modifier: null,
      }),
    },
    { name: "id$ebnf$1", symbols: [/[a-zA-Z0-9_-]/] },
    {
      name: "id$ebnf$1",
      symbols: ["id$ebnf$1", /[a-zA-Z0-9_-]/],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    { name: "id", symbols: ["id$ebnf$1"], postprocess: (d) => d[0].join("") },
    { name: "integer$ebnf$1", symbols: [{ literal: "-" }], postprocess: id },
    { name: "integer$ebnf$1", symbols: [], postprocess: () => null },
    { name: "integer$ebnf$2", symbols: [/[0-9]/] },
    {
      name: "integer$ebnf$2",
      symbols: ["integer$ebnf$2", /[0-9]/],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "integer",
      symbols: ["integer$ebnf$1", "integer$ebnf$2"],
      postprocess: (d) => ({
        value: BigInt((d[0] ?? "") + d[1].join("")),
        repr: (d[0] ?? "") + d[1].join(""),
      }),
    },
    { name: "string$ebnf$1", symbols: [] },
    {
      name: "string$ebnf$1",
      symbols: ["string$ebnf$1", /[^']/],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "string",
      symbols: [{ literal: "'" }, "string$ebnf$1", { literal: "'" }],
      postprocess: (d) => ({ value: d[1].join(""), repr: `'${d[1].join("")}'` }),
    },
    { name: "string$ebnf$2", symbols: [] },
    {
      name: "string$ebnf$2",
      symbols: ["string$ebnf$2", /[^"]/],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "string",
      symbols: [{ literal: '"' }, "string$ebnf$2", { literal: '"' }],
      postprocess: (d) => ({ value: d[1].join(""), repr: `"${d[1].join("")}"` }),
    },
    { name: "variable$ebnf$1", symbols: ["id"], postprocess: id },
    { name: "variable$ebnf$1", symbols: [], postprocess: () => null },
    {
      name: "variable",
      symbols: [{ literal: "$" }, "variable$ebnf$1"],
      postprocess: (d, loc) => ({
        value: { variableName: d[1] || "", startLoc: loc },
        repr: `$${d[1] || ""}`,
      }),
    },
    { name: "decimal$ebnf$1", symbols: [{ literal: "-" }], postprocess: id },
    { name: "decimal$ebnf$1", symbols: [], postprocess: () => null },
    { name: "decimal$ebnf$2", symbols: [/[0-9]/] },
    {
      name: "decimal$ebnf$2",
      symbols: ["decimal$ebnf$2", /[0-9]/],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    { name: "decimal$ebnf$3", symbols: [/[0-9]/] },
    {
      name: "decimal$ebnf$3",
      symbols: ["decimal$ebnf$3", /[0-9]/],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "decimal",
      symbols: ["decimal$ebnf$1", "decimal$ebnf$2", { literal: "." }, "decimal$ebnf$3"],
      postprocess: (d) => {
        const repr = (d[0] ?? "") + d[1].join("") + "." + d[3].join("");
        return { value: Number(repr), repr };
      },
    },
    { name: "value", symbols: ["integer"], postprocess: (d) => d[0] },
    { name: "value", symbols: ["decimal"], postprocess: (d) => d[0] },
    { name: "value", symbols: ["string"], postprocess: (d) => d[0] },
    {
      name: "value$string$1",
      symbols: [{ literal: "t" }, { literal: "r" }, { literal: "u" }, { literal: "e" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "value",
      symbols: ["value$string$1"],
      postprocess: (d) => ({ value: true, repr: "true" }),
    },
    {
      name: "value$string$2",
      symbols: [
        { literal: "f" },
        { literal: "a" },
        { literal: "l" },
        { literal: "s" },
        { literal: "e" },
      ],
      postprocess: (d) => d.join(""),
    },
    {
      name: "value",
      symbols: ["value$string$2"],
      postprocess: (d) => ({ value: false, repr: "false" }),
    },
    { name: "value", symbols: ["variable"], postprocess: (d) => d[0] },
    {
      name: "comparisonOperator$string$1",
      symbols: [{ literal: "=" }, { literal: "=" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "comparisonOperator",
      symbols: ["comparisonOperator$string$1"],
      postprocess: () => "==",
    },
    {
      name: "comparisonOperator$string$2",
      symbols: [{ literal: "!" }, { literal: "=" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "comparisonOperator",
      symbols: ["comparisonOperator$string$2"],
      postprocess: () => "!=",
    },
    {
      name: "comparisonOperator$string$3",
      symbols: [{ literal: ">" }, { literal: "=" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "comparisonOperator",
      symbols: ["comparisonOperator$string$3"],
      postprocess: () => ">=",
    },
    {
      name: "comparisonOperator$string$4",
      symbols: [{ literal: "<" }, { literal: "=" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "comparisonOperator",
      symbols: ["comparisonOperator$string$4"],
      postprocess: () => "<=",
    },
    { name: "comparisonOperator", symbols: [{ literal: ">" }], postprocess: () => ">" },
    { name: "comparisonOperator", symbols: [{ literal: "<" }], postprocess: () => "<" },
    { name: "topicName$ebnf$1", symbols: ["slashID"] },
    {
      name: "topicName$ebnf$1",
      symbols: ["topicName$ebnf$1", "slashID"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "topicName",
      symbols: ["topicName$ebnf$1"],
      postprocess: (d) => ({ value: d[0].join(""), repr: d[0].join("") }),
    },
    { name: "topicName$ebnf$2", symbols: [] },
    {
      name: "topicName$ebnf$2",
      symbols: ["topicName$ebnf$2", "slashID"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "topicName",
      symbols: ["id", "topicName$ebnf$2"],
      postprocess: (d) => ({ value: d[0] + d[1].join(""), repr: d[0] + d[1].join("") }),
    },
    { name: "topicName", symbols: ["quotedString"], postprocess: id },
    { name: "topicName", symbols: ["backtickName"], postprocess: id },
    { name: "slashID$ebnf$1", symbols: ["id"], postprocess: id },
    { name: "slashID$ebnf$1", symbols: [], postprocess: () => null },
    {
      name: "slashID",
      symbols: [{ literal: "/" }, "slashID$ebnf$1"],
      postprocess: (d) => d.join(""),
    },
    { name: "quotedString$ebnf$1", symbols: [] },
    { name: "quotedString$ebnf$1$subexpression$1", symbols: [/[^"\\]/] },
    {
      name: "quotedString$ebnf$1$subexpression$1$string$1",
      symbols: [{ literal: "\\" }, { literal: "\\" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "quotedString$ebnf$1$subexpression$1",
      symbols: ["quotedString$ebnf$1$subexpression$1$string$1"],
      postprocess: (d) => "\\",
    },
    {
      name: "quotedString$ebnf$1$subexpression$1$string$2",
      symbols: [{ literal: "\\" }, { literal: '"' }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "quotedString$ebnf$1$subexpression$1",
      symbols: ["quotedString$ebnf$1$subexpression$1$string$2"],
      postprocess: (d) => `"`,
    },
    {
      name: "quotedString$ebnf$1",
      symbols: ["quotedString$ebnf$1", "quotedString$ebnf$1$subexpression$1"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "quotedString",
      symbols: [{ literal: '"' }, "quotedString$ebnf$1", { literal: '"' }],
      postprocess: (d) => ({
        value: d[1].join(""),
        repr: `"${d[1].join("").replace(/[\\"]/g, (char) => `\\${char}`)}"`,
      }),
    },
    { name: "backtickName$ebnf$1$subexpression$1", symbols: [/[^`]/] },
    {
      name: "backtickName$ebnf$1$subexpression$1$string$1",
      symbols: [{ literal: "`" }, { literal: "`" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "backtickName$ebnf$1$subexpression$1",
      symbols: ["backtickName$ebnf$1$subexpression$1$string$1"],
      postprocess: () => "`",
    },
    { name: "backtickName$ebnf$1", symbols: ["backtickName$ebnf$1$subexpression$1"] },
    { name: "backtickName$ebnf$1$subexpression$2", symbols: [/[^`]/] },
    {
      name: "backtickName$ebnf$1$subexpression$2$string$1",
      symbols: [{ literal: "`" }, { literal: "`" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "backtickName$ebnf$1$subexpression$2",
      symbols: ["backtickName$ebnf$1$subexpression$2$string$1"],
      postprocess: () => "`",
    },
    {
      name: "backtickName$ebnf$1",
      symbols: ["backtickName$ebnf$1", "backtickName$ebnf$1$subexpression$2"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "backtickName",
      symbols: [{ literal: "`" }, "backtickName$ebnf$1", { literal: "`" }],
      postprocess: (d) => {
        const value = d[1].join("");
        return { value, repr: `\`${value.replace(/`/g, "``")}\`` };
      },
    },
    { name: "messagePath$ebnf$1", symbols: [] },
    {
      name: "messagePath$ebnf$1",
      symbols: ["messagePath$ebnf$1", "messagePathElement"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    { name: "messagePath$ebnf$2", symbols: [{ literal: "." }], postprocess: id },
    { name: "messagePath$ebnf$2", symbols: [], postprocess: () => null },
    {
      name: "messagePath",
      symbols: ["messagePath$ebnf$1", "messagePath$ebnf$2", "position"],
      postprocess: (d) =>
        d[0]
          .reduce((acc, arr) => acc.concat(arr), [])
          .concat(
            d[1] ? [{ type: "name", name: "", repr: "", loc: { start: d[2] - 1, end: d[2] } }] : [],
          ),
    },
    { name: "messagePathElement$ebnf$1", symbols: ["slice"], postprocess: id },
    { name: "messagePathElement$ebnf$1", symbols: [], postprocess: () => null },
    { name: "messagePathElement$ebnf$2", symbols: ["filter"], postprocess: id },
    { name: "messagePathElement$ebnf$2", symbols: [], postprocess: () => null },
    {
      name: "messagePathElement",
      symbols: [{ literal: "." }, "name", "messagePathElement$ebnf$1", "messagePathElement$ebnf$2"],
      postprocess: (d) => [d[1], d[2], d[3]].filter((x) => x !== null),
    },
    { name: "messagePathElement", symbols: ["filter"], postprocess: id },
    { name: "messagePathElement", symbols: ["logicFilter"], postprocess: id },
    { name: "messagePathElement", symbols: ["modifier"], postprocess: id },
    {
      name: "name",
      symbols: ["id", "position"],
      postprocess: (d, start) => ({
        type: "name",
        name: d[0],
        repr: d[0],
        loc: { start, end: d[1] },
      }),
    },
    {
      name: "name",
      symbols: ["quotedString", "position"],
      postprocess: (d, start) => ({
        type: "name",
        name: d[0].value,
        repr: d[0].repr,
        loc: { start, end: d[1] },
      }),
    },
    {
      name: "name",
      symbols: ["backtickName", "position"],
      postprocess: (d, start) => ({
        type: "name",
        name: d[0].value,
        repr: d[0].repr,
        loc: { start, end: d[1] },
      }),
    },
    { name: "sliceVal", symbols: ["integer"], postprocess: (d) => Number(d[0].value) },
    { name: "sliceVal", symbols: ["variable"], postprocess: (d) => d[0].value },
    {
      name: "slice",
      symbols: [{ literal: "[" }, "sliceVal", { literal: "]" }, "position"],
      postprocess: (d, start) => ({
        type: "slice",
        start: d[1],
        end: d[1],
        loc: { start, end: d[3] },
      }),
    },
    { name: "slice$ebnf$1", symbols: ["sliceVal"], postprocess: id },
    { name: "slice$ebnf$1", symbols: [], postprocess: () => null },
    { name: "slice$ebnf$2", symbols: ["sliceVal"], postprocess: id },
    { name: "slice$ebnf$2", symbols: [], postprocess: () => null },
    {
      name: "slice",
      symbols: [
        { literal: "[" },
        "slice$ebnf$1",
        { literal: ":" },
        "slice$ebnf$2",
        { literal: "]" },
        "position",
      ],
      postprocess: (d, start) => ({
        type: "slice",
        start: d[1] === null ? 0 : d[1],
        end: d[3] === null ? Infinity : d[3],
        loc: { start, end: d[5] },
      }),
    },
    { name: "simplePath$ebnf$1", symbols: [] },
    { name: "simplePath$ebnf$1$subexpression$1", symbols: [{ literal: "." }, "id"] },
    {
      name: "simplePath$ebnf$1",
      symbols: ["simplePath$ebnf$1", "simplePath$ebnf$1$subexpression$1"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "simplePath",
      symbols: ["id", "simplePath$ebnf$1"],
      postprocess: (d) => [d[0]].concat(d[1].map((d) => d[1])),
    },
    { name: "filter$ebnf$1", symbols: ["simplePath"], postprocess: id },
    { name: "filter$ebnf$1", symbols: [], postprocess: () => null },
    {
      name: "filter",
      symbols: [{ literal: "{" }, "filter$ebnf$1", { literal: "}" }, "position"],
      postprocess: (d, loc) => ({
        type: "filter",
        path: d[1] || [],
        value: undefined,
        nameLoc: loc + 1,
        valueLoc: loc + 1,
        repr: (d[1] || []).join("."),
        loc: { start: loc, end: d[3] },
      }),
    },
    { name: "filter$ebnf$2", symbols: ["simplePath"], postprocess: id },
    { name: "filter$ebnf$2", symbols: [], postprocess: () => null },
    {
      name: "filter",
      symbols: [
        { literal: "{" },
        "filter$ebnf$2",
        "comparisonOperator",
        "value",
        { literal: "}" },
        "position",
      ],
      postprocess: (d, loc) => ({
        type: "filter",
        path: d[1] || [],
        operator: d[2],
        value: d[3].value,
        nameLoc: loc + 1,
        valueLoc: loc + 1 + (d[1] || []).join(".").length + d[2].length,
        repr: `${(d[1] || []).join(".")}${d[2]}${d[3].repr}`,
        loc: { start: loc, end: d[5] },
      }),
    },
    { name: "filter$ebnf$3", symbols: ["simplePath"], postprocess: id },
    { name: "filter$ebnf$3", symbols: [], postprocess: () => null },
    {
      name: "filter",
      symbols: [
        { literal: "{" },
        "filter$ebnf$3",
        "comparisonOperator",
        "enumName",
        { literal: "}" },
        "position",
      ],
      postprocess: (d, loc) => ({
        type: "filter",
        path: d[1] || [],
        operator: d[2],
        value: d[3],
        isEnum: true,
        nameLoc: loc + 1,
        valueLoc: loc + 1 + (d[1] || []).join(".").length + d[2].length,
        repr: `${(d[1] || []).join(".")}${d[2]}${d[3]}`,
        loc: { start: loc, end: d[5] },
      }),
    },
    { name: "enumName$ebnf$1", symbols: [] },
    {
      name: "enumName$ebnf$1",
      symbols: ["enumName$ebnf$1", /[a-zA-Z0-9_]/],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "enumName",
      symbols: [/[a-zA-Z_]/, "enumName$ebnf$1"],
      postprocess: (d, _loc, reject) => {
        const name = d[0] + d[1].join("");
        return KEYWORDS.slice(0, 3).includes(name) ? reject : name;
      },
    },
    {
      name: "logicFilter",
      symbols: [{ literal: "{" }, "filterOr", { literal: "}" }, "position"],
      postprocess: (d, start, reject) => {
        const f = d[1];
        if (f.logic == undefined && (f.operator == undefined || f.value !== null)) {
          // Unless spaced like `{a == 1}` or in parentheses, a plain comparison or bare field
          const head = f.path.join(".") + f.operator;
          const plain =
            f.operator == undefined || (f.repr.startsWith(head) && f.repr[head.length] !== " ");
          if (plain) {
            return reject;
          }
        }
        return { ...f, loc: { start, end: d[3] } };
      },
    },
    {
      name: "filterOr$string$1",
      symbols: [{ literal: "o" }, { literal: "r" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "filterOr",
      symbols: ["filterOr", "filterSpace", "filterOr$string$1", "filterSpace", "filterAnd"],
      postprocess: (d, loc) =>
        logicFilter("or", [d[0], d[4]], d[0].repr + d[1] + "or" + d[3] + d[4].repr, loc),
    },
    { name: "filterOr", symbols: ["filterAnd"], postprocess: id },
    {
      name: "filterAnd$string$1",
      symbols: [{ literal: "a" }, { literal: "n" }, { literal: "d" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "filterAnd",
      symbols: ["filterAnd", "filterSpace", "filterAnd$string$1", "filterSpace", "filterNot"],
      postprocess: (d, loc) =>
        logicFilter("and", [d[0], d[4]], d[0].repr + d[1] + "and" + d[3] + d[4].repr, loc),
    },
    { name: "filterAnd", symbols: ["filterNot"], postprocess: id },
    {
      name: "filterNot$string$1",
      symbols: [{ literal: "n" }, { literal: "o" }, { literal: "t" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "filterNot",
      symbols: ["filterNot$string$1", "filterSpace", "filterNot"],
      postprocess: (d, loc) => logicFilter("not", [d[2]], "not" + d[1] + d[2].repr, loc),
    },
    { name: "filterNot", symbols: ["filterAtom"], postprocess: id },
    { name: "filterAtom$ebnf$1", symbols: ["filterSpace"], postprocess: id },
    { name: "filterAtom$ebnf$1", symbols: [], postprocess: () => null },
    { name: "filterAtom$ebnf$2", symbols: ["filterSpace"], postprocess: id },
    { name: "filterAtom$ebnf$2", symbols: [], postprocess: () => null },
    {
      name: "filterAtom",
      symbols: [
        "simplePath",
        "filterAtom$ebnf$1",
        "comparisonOperator",
        "filterAtom$ebnf$2",
        "position",
        "filterValue",
      ],
      postprocess: (d, loc) => ({
        type: "filter",
        path: d[0],
        operator: d[2],
        value: d[5].value,
        ...(d[5].isEnum ? { isEnum: true } : {}),
        nameLoc: loc,
        valueLoc: d[4],
        repr: d[0].join(".") + (d[1] ?? "") + d[2] + (d[3] ?? "") + d[5].repr,
      }),
    },
    {
      name: "filterAtom",
      symbols: ["simplePath"],
      postprocess: (d, loc, reject) =>
        d[0].length === 1 && KEYWORDS.includes(d[0][0])
          ? reject
          : { type: "filter", path: d[0], nameLoc: loc, valueLoc: loc, repr: d[0].join(".") },
    },
    { name: "filterAtom$ebnf$3", symbols: ["filterSpace"], postprocess: id },
    { name: "filterAtom$ebnf$3", symbols: [], postprocess: () => null },
    { name: "filterAtom$ebnf$4", symbols: ["filterSpace"], postprocess: id },
    { name: "filterAtom$ebnf$4", symbols: [], postprocess: () => null },
    {
      name: "filterAtom",
      symbols: [
        { literal: "(" },
        "filterAtom$ebnf$3",
        "filterOr",
        "filterAtom$ebnf$4",
        { literal: ")" },
      ],
      postprocess: (d) => ({ ...d[2], repr: `(${d[1] ?? ""}${d[2].repr}${d[3] ?? ""})` }),
    },
    { name: "filterValue", symbols: ["value"], postprocess: id },
    {
      name: "filterValue",
      symbols: ["enumName"],
      postprocess: (d) => ({ value: d[0], repr: d[0], isEnum: true }),
    },
    {
      name: "filterValue$string$1",
      symbols: [{ literal: "n" }, { literal: "u" }, { literal: "l" }, { literal: "l" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "filterValue",
      symbols: ["filterValue$string$1"],
      postprocess: () => ({ value: null, repr: "null" }),
    },
    { name: "filterSpace$ebnf$1", symbols: [{ literal: " " }] },
    {
      name: "filterSpace$ebnf$1",
      symbols: ["filterSpace$ebnf$1", { literal: " " }],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    { name: "filterSpace", symbols: ["filterSpace$ebnf$1"], postprocess: (d) => d[0].join("") },
    {
      name: "modifier$string$1",
      symbols: [{ literal: "." }, { literal: "@" }],
      postprocess: (d) => d.join(""),
    },
    { name: "modifier$ebnf$1", symbols: ["id"], postprocess: id },
    { name: "modifier$ebnf$1", symbols: [], postprocess: () => null },
    { name: "modifier$ebnf$2", symbols: ["modifierArgs"], postprocess: id },
    { name: "modifier$ebnf$2", symbols: [], postprocess: () => null },
    {
      name: "modifier",
      symbols: ["modifier$string$1", "modifier$ebnf$1", "modifier$ebnf$2", "position"],
      postprocess: (d, start) => {
        const name = d[1] || "";
        const args = d[2] || { args: [], repr: "" };
        return {
          type: "modifier",
          name,
          args: args.args,
          repr: name + args.repr,
          loc: { start, end: d[3] },
        };
      },
    },
    { name: "modifierArgs$ebnf$1", symbols: [] },
    {
      name: "modifierArgs$ebnf$1$subexpression$1",
      symbols: ["_", { literal: "," }, "_", "modifierArg"],
    },
    {
      name: "modifierArgs$ebnf$1",
      symbols: ["modifierArgs$ebnf$1", "modifierArgs$ebnf$1$subexpression$1"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "modifierArgs",
      symbols: [{ literal: "(" }, "_", "modifierArg", "modifierArgs$ebnf$1", "_", { literal: ")" }],
      postprocess: (d) => {
        const all = [d[2], ...d[3].map((x) => x[3])];
        return { args: all.map((a) => a.value), repr: `(${all.map((a) => a.repr).join(", ")})` };
      },
    },
    {
      name: "modifierArg",
      symbols: ["integer"],
      postprocess: (d) => ({ value: Number(d[0].value), repr: d[0].repr }),
    },
    { name: "modifierArg", symbols: ["decimal"], postprocess: id },
    { name: "modifierArg", symbols: ["variable"], postprocess: id },
    {
      name: "modifierArg",
      symbols: ["simplePath"],
      postprocess: (d, _loc, reject) =>
        /^[0-9-]/.test(d[0][0]) ? reject : { value: d[0], repr: d[0].join(".") },
    },
    { name: "modifierArg$ebnf$1", symbols: ["slashID"] },
    {
      name: "modifierArg$ebnf$1",
      symbols: ["modifierArg$ebnf$1", "slashID"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    { name: "modifierArg$ebnf$2$subexpression$1", symbols: [{ literal: "." }, "id"] },
    { name: "modifierArg$ebnf$2", symbols: ["modifierArg$ebnf$2$subexpression$1"] },
    { name: "modifierArg$ebnf$2$subexpression$2", symbols: [{ literal: "." }, "id"] },
    {
      name: "modifierArg$ebnf$2",
      symbols: ["modifierArg$ebnf$2", "modifierArg$ebnf$2$subexpression$2"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "modifierArg",
      symbols: ["modifierArg$ebnf$1", "modifierArg$ebnf$2"],
      postprocess: (d) => {
        const topicName = d[0].join("");
        const path = d[1].map((x) => x[1]);
        return { value: { topicName, path }, repr: [topicName, ...path].join(".") };
      },
    },
    { name: "_$ebnf$1", symbols: [] },
    {
      name: "_$ebnf$1",
      symbols: ["_$ebnf$1", { literal: " " }],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    { name: "_", symbols: ["_$ebnf$1"], postprocess: () => null },
    { name: "expressionMain", symbols: ["_", "expression", "_"], postprocess: (d) => d[1] },
    { name: "expression", symbols: ["logicalOr"], postprocess: id },
    {
      name: "logicalOr$string$1",
      symbols: [{ literal: "o" }, { literal: "r" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "logicalOr",
      symbols: ["logicalOr", "__", "logicalOr$string$1", "__", "logicalAnd"],
      postprocess: (d) => ({ kind: "binary", op: "or", left: d[0], right: d[4] }),
    },
    { name: "logicalOr", symbols: ["logicalAnd"], postprocess: id },
    {
      name: "logicalAnd$string$1",
      symbols: [{ literal: "a" }, { literal: "n" }, { literal: "d" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "logicalAnd",
      symbols: ["logicalAnd", "__", "logicalAnd$string$1", "__", "logicalNot"],
      postprocess: (d) => ({ kind: "binary", op: "and", left: d[0], right: d[4] }),
    },
    { name: "logicalAnd", symbols: ["logicalNot"], postprocess: id },
    {
      name: "logicalNot$string$1",
      symbols: [{ literal: "n" }, { literal: "o" }, { literal: "t" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "logicalNot",
      symbols: ["logicalNot$string$1", "__", "logicalNot"],
      postprocess: (d) => ({ kind: "unary", op: "not", operand: d[2] }),
    },
    { name: "logicalNot", symbols: ["comparison"], postprocess: id },
    {
      name: "comparison",
      symbols: ["additive", "__", "comparisonOperator", "__", "additive"],
      postprocess: (d) => ({ kind: "binary", op: d[2], left: d[0], right: d[4] }),
    },
    {
      name: "comparison$subexpression$1$string$1",
      symbols: [{ literal: "=" }, { literal: "=" }],
      postprocess: (d) => d.join(""),
    },
    { name: "comparison$subexpression$1", symbols: ["comparison$subexpression$1$string$1"] },
    {
      name: "comparison$subexpression$1$string$2",
      symbols: [{ literal: "!" }, { literal: "=" }],
      postprocess: (d) => d.join(""),
    },
    { name: "comparison$subexpression$1", symbols: ["comparison$subexpression$1$string$2"] },
    {
      name: "comparison$string$1",
      symbols: [{ literal: "n" }, { literal: "u" }, { literal: "l" }, { literal: "l" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "comparison",
      symbols: ["additive", "__", "comparison$subexpression$1", "__", "comparison$string$1"],
      postprocess: (d) => ({
        kind: "binary",
        op: d[2][0],
        left: d[0],
        right: { kind: "literal", value: null },
      }),
    },
    { name: "comparison", symbols: ["additive"], postprocess: id },
    { name: "additive$subexpression$1", symbols: [{ literal: "+" }] },
    { name: "additive$subexpression$1", symbols: [{ literal: "-" }] },
    {
      name: "additive",
      symbols: ["additive", "__", "additive$subexpression$1", "__", "multiplicative"],
      postprocess: (d) => ({ kind: "binary", op: d[2][0], left: d[0], right: d[4] }),
    },
    { name: "additive", symbols: ["multiplicative"], postprocess: id },
    { name: "multiplicative$subexpression$1", symbols: [{ literal: "*" }] },
    { name: "multiplicative$subexpression$1", symbols: [{ literal: "/" }] },
    { name: "multiplicative$subexpression$1", symbols: [{ literal: "%" }] },
    {
      name: "multiplicative",
      symbols: ["multiplicative", "__", "multiplicative$subexpression$1", "__", "unary"],
      postprocess: (d) => ({ kind: "binary", op: d[2][0], left: d[0], right: d[4] }),
    },
    { name: "multiplicative", symbols: ["unary"], postprocess: id },
    { name: "unary$subexpression$1", symbols: [{ literal: "-" }] },
    { name: "unary$subexpression$1", symbols: [{ literal: "+" }] },
    {
      name: "unary",
      symbols: ["unary$subexpression$1", "_", "unary"],
      postprocess: (d) => ({ kind: "unary", op: d[0][0], operand: d[2] }),
    },
    { name: "unary", symbols: ["power"], postprocess: id },
    {
      name: "power$string$1",
      symbols: [{ literal: "*" }, { literal: "*" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "power",
      symbols: ["primary", "__", "power$string$1", "__", "unary"],
      postprocess: (d) => ({ kind: "binary", op: "**", left: d[0], right: d[4] }),
    },
    { name: "power", symbols: ["primary"], postprocess: id },
    {
      name: "primary",
      symbols: ["number"],
      postprocess: (d) => ({ kind: "literal", value: d[0] }),
    },
    {
      name: "primary",
      symbols: ["stringLiteral"],
      postprocess: (d) => ({ kind: "literal", value: d[0] }),
    },
    {
      name: "primary$string$1",
      symbols: [{ literal: "t" }, { literal: "r" }, { literal: "u" }, { literal: "e" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "primary",
      symbols: ["primary$string$1"],
      postprocess: () => ({ kind: "literal", value: true }),
    },
    {
      name: "primary$string$2",
      symbols: [
        { literal: "f" },
        { literal: "a" },
        { literal: "l" },
        { literal: "s" },
        { literal: "e" },
      ],
      postprocess: (d) => d.join(""),
    },
    {
      name: "primary",
      symbols: ["primary$string$2"],
      postprocess: () => ({ kind: "literal", value: false }),
    },
    {
      name: "primary",
      symbols: ["variable"],
      postprocess: (d) => ({ kind: "variable", ...d[0].value }),
    },
    { name: "primary$ebnf$1", symbols: [] },
    {
      name: "primary$ebnf$1",
      symbols: ["primary$ebnf$1", "modifier"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "primary",
      symbols: [
        { literal: "(" },
        "_",
        "expression",
        "_",
        { literal: ")" },
        "position",
        "primary$ebnf$1",
      ],
      postprocess: (d) =>
        d[6].length === 0 && d[2].kind !== "modified"
          ? d[2]
          : { kind: "modified", expression: d[2], modifiers: d[6], end: d[5] },
    },
    {
      name: "primary",
      symbols: ["expressionTopic", "position", "messagePath"],
      postprocess: (d, start) => ({
        kind: "path",
        topicName: d[0].value,
        topicNameRepr: d[0].repr,
        topicLoc: { start, end: d[1] },
        messagePath: d[2],
      }),
    },
    {
      name: "primary",
      symbols: ["quotedString", "position", "messagePath"],
      postprocess: (d, start, reject) =>
        d[2].length === 0
          ? reject
          : {
              kind: "path",
              topicName: d[0].value,
              topicNameRepr: d[0].repr,
              topicLoc: { start, end: d[1] },
              messagePath: d[2],
            },
    },
    { name: "position", symbols: [], postprocess: (_d, loc) => loc },
    { name: "expressionTopic$ebnf$1", symbols: ["slashID"] },
    {
      name: "expressionTopic$ebnf$1",
      symbols: ["expressionTopic$ebnf$1", "slashID"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "expressionTopic",
      symbols: ["expressionTopic$ebnf$1"],
      postprocess: (d) => ({ value: d[0].join(""), repr: d[0].join("") }),
    },
    { name: "expressionTopic$ebnf$2", symbols: [] },
    {
      name: "expressionTopic$ebnf$2",
      symbols: ["expressionTopic$ebnf$2", /[a-zA-Z0-9_-]/],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    { name: "expressionTopic$ebnf$3", symbols: [] },
    {
      name: "expressionTopic$ebnf$3",
      symbols: ["expressionTopic$ebnf$3", "slashID"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "expressionTopic",
      symbols: [/[a-zA-Z_]/, "expressionTopic$ebnf$2", "expressionTopic$ebnf$3"],
      postprocess: (d, _loc, reject) => {
        const head = d[0] + d[1].join("");
        if (KEYWORDS.includes(head)) {
          return reject;
        }
        const value = head + d[2].join("");
        return { value, repr: value };
      },
    },
    { name: "expressionTopic", symbols: ["backtickName"], postprocess: id },
    { name: "number", symbols: ["decimalDigits"], postprocess: (d) => BigInt(d[0]) },
    { name: "number$ebnf$1", symbols: ["decimalDigits"], postprocess: id },
    { name: "number$ebnf$1", symbols: [], postprocess: () => null },
    { name: "number$ebnf$2", symbols: ["exponent"], postprocess: id },
    { name: "number$ebnf$2", symbols: [], postprocess: () => null },
    {
      name: "number",
      symbols: ["number$ebnf$1", { literal: "." }, /[0-9]/, "digitsTail", "number$ebnf$2"],
      postprocess: (d) => Number(`${d[0] ?? "0"}.${d[2]}${d[3]}${d[4] ?? ""}`),
    },
    {
      name: "number",
      symbols: ["decimalDigits", "exponent"],
      postprocess: (d) => Number(d[0] + d[1]),
    },
    { name: "number$ebnf$3", symbols: [] },
    {
      name: "number$ebnf$3",
      symbols: ["number$ebnf$3", /[0-9a-fA-F_]/],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "number",
      symbols: [{ literal: "0" }, /[xX]/, /[0-9a-fA-F]/, "number$ebnf$3"],
      postprocess: (d, _l, reject) => radixInteger("0x", d[2] + d[3].join(""), reject),
    },
    { name: "number$ebnf$4", symbols: [] },
    {
      name: "number$ebnf$4",
      symbols: ["number$ebnf$4", /[01_]/],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "number",
      symbols: [{ literal: "0" }, /[bB]/, /[01]/, "number$ebnf$4"],
      postprocess: (d, _l, reject) => radixInteger("0b", d[2] + d[3].join(""), reject),
    },
    { name: "number$ebnf$5", symbols: [] },
    {
      name: "number$ebnf$5",
      symbols: ["number$ebnf$5", /[0-7_]/],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "number",
      symbols: [{ literal: "0" }, /[oO]/, /[0-7]/, "number$ebnf$5"],
      postprocess: (d, _l, reject) => radixInteger("0o", d[2] + d[3].join(""), reject),
    },
    { name: "decimalDigits", symbols: [{ literal: "0" }], postprocess: () => "0" },
    { name: "decimalDigits", symbols: [/[1-9]/, "digitsTail"], postprocess: (d) => d[0] + d[1] },
    { name: "digitsTail$ebnf$1", symbols: [] },
    {
      name: "digitsTail$ebnf$1$subexpression$1$ebnf$1",
      symbols: [{ literal: "_" }],
      postprocess: id,
    },
    { name: "digitsTail$ebnf$1$subexpression$1$ebnf$1", symbols: [], postprocess: () => null },
    {
      name: "digitsTail$ebnf$1$subexpression$1",
      symbols: ["digitsTail$ebnf$1$subexpression$1$ebnf$1", /[0-9]/],
    },
    {
      name: "digitsTail$ebnf$1",
      symbols: ["digitsTail$ebnf$1", "digitsTail$ebnf$1$subexpression$1"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "digitsTail",
      symbols: ["digitsTail$ebnf$1"],
      postprocess: (d) => d[0].map((x) => x[1]).join(""),
    },
    { name: "exponent$ebnf$1", symbols: [/[+-]/], postprocess: id },
    { name: "exponent$ebnf$1", symbols: [], postprocess: () => null },
    {
      name: "exponent",
      symbols: [/[eE]/, "exponent$ebnf$1", /[0-9]/, "digitsTail"],
      postprocess: (d) => `e${d[1] ?? ""}${d[2]}${d[3]}`,
    },
    { name: "stringLiteral$ebnf$1", symbols: [] },
    { name: "stringLiteral$ebnf$1$subexpression$1", symbols: ["doubleQuotedChar"] },
    { name: "stringLiteral$ebnf$1$subexpression$1", symbols: ["escapedChar"] },
    {
      name: "stringLiteral$ebnf$1",
      symbols: ["stringLiteral$ebnf$1", "stringLiteral$ebnf$1$subexpression$1"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "stringLiteral",
      symbols: [{ literal: '"' }, "stringLiteral$ebnf$1", { literal: '"' }],
      postprocess: (d) => d[1].map((x) => x[0]).join(""),
    },
    { name: "stringLiteral$ebnf$2", symbols: [] },
    { name: "stringLiteral$ebnf$2$subexpression$1", symbols: ["singleQuotedChar"] },
    { name: "stringLiteral$ebnf$2$subexpression$1", symbols: ["escapedChar"] },
    {
      name: "stringLiteral$ebnf$2",
      symbols: ["stringLiteral$ebnf$2", "stringLiteral$ebnf$2$subexpression$1"],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    {
      name: "stringLiteral",
      symbols: [{ literal: "'" }, "stringLiteral$ebnf$2", { literal: "'" }],
      postprocess: (d) => d[1].map((x) => x[0]).join(""),
    },
    { name: "doubleQuotedChar", symbols: [/[^"\\\n]/], postprocess: id },
    { name: "singleQuotedChar", symbols: [/[^'\\\n]/], postprocess: id },
    {
      name: "escapedChar",
      symbols: [{ literal: "\\" }, /[\\"'/bfnrt]/],
      postprocess: (d) => ESCAPES[d[1]],
    },
    {
      name: "escapedChar$string$1",
      symbols: [{ literal: "\\" }, { literal: "u" }],
      postprocess: (d) => d.join(""),
    },
    {
      name: "escapedChar",
      symbols: ["escapedChar$string$1", /[0-9a-fA-F]/, /[0-9a-fA-F]/, /[0-9a-fA-F]/, /[0-9a-fA-F]/],
      postprocess: (d) => String.fromCharCode(parseInt(d.slice(1).join(""), 16)),
    },
    { name: "__$ebnf$1", symbols: [{ literal: " " }] },
    {
      name: "__$ebnf$1",
      symbols: ["__$ebnf$1", { literal: " " }],
      postprocess: (d) => d[0].concat([d[1]]),
    },
    { name: "__", symbols: ["__$ebnf$1"], postprocess: () => null },
  ],
  ParserStart: "main",
};

export default grammar;
