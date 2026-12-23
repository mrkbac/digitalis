#  Copyright (c) 2018-present, Cruise LLC
#
#  This source code is licensed under the Apache License, Version 2.0,
#  found in the LICENSE file in the root directory of this source tree.
#  You may not use this file except in compliance with the License.

# This grammar matches topic/message paths like this:
#
# /some/topic.sub_msgs[0].some_field
#
# The part with slashes is the topic name, and the part after that is the
# message path. This is a slight break from ROS convention, but makes it
# easier for both humans and computers to understand what's going on.
#
# For more examples, please see parseRosPath.test.js
# Compiled to grammar.gen.ts by `pnpm gen:grammar`.
@preprocessor typescript

@{%
const ESCAPES: Record<string, string> = { "\\": "\\", '"': '"', "'": "'", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

// `_` may only separate digits: `0x_1` and `0x1_` are invalid.
function radixInteger(prefix: string, digits: string, reject: object): bigint | object {
  return digits.endsWith("_") || digits.includes("__") ? reject : BigInt(prefix + digits.replace(/_/g, ""));
}

// Words that are never a bare field or enum name in filters, nor a topic in expressions.
const KEYWORDS = ["true", "false", "null", "and", "or", "not"];

// A filter combining `operands` with `not`, `and` or `or`; `repr` is its exact source text.
function logicFilter(op: string, operands: object[], repr: string, loc: number) {
  return { type: "filter", path: [], nameLoc: loc, valueLoc: loc, repr, logic: { op, operands } };
}
%}

# A time-series modifier (e.g. `.@derivative`) and the modifiers after it are moved out of
# `messagePath` by parseMessagePath.
main -> topicName position messagePath:?
  {%
    (d, start) => ({
      topicName: d[0].value,
      topicNameRepr: d[0].repr,
      topicLoc: { start, end: d[1] },
      messagePath: d[2] || [],
      modifier: null,
    })
  %}

## Primitives

# A typical id like `some_thing_123`.
id -> [a-zA-Z0-9_-]:+
  {% (d) => d[0].join("") %}

# Integer.
integer
   -> "-":? [0-9]:+  {% (d) => ({ value: BigInt((d[0] ?? "") + d[1].join("")), repr: (d[0] ?? "") + d[1].join("") }) %}

# String of the form 'hi' or "hi". No escaping supported.
string
   -> "'" [^']:* "'"   {% (d) => ({ value: d[1].join(""), repr: `'${d[1].join("")}'` }) %}
    | "\"" [^"]:* "\"" {% (d) => ({ value: d[1].join(""), repr: `"${d[1].join("")}"` }) %}

variable -> "$" id:? {% (d, loc) => ({ value: {variableName: d[1] || "", startLoc: loc }, repr: `$${d[1] || ""}` }) %}

# Decimal number like `0.5` or `-3.25`. Integers use `integer` to keep int64 precision.
decimal -> "-":? [0-9]:+ "." [0-9]:+
  {% (d) => { const repr = (d[0] ?? "") + d[1].join("") + "." + d[3].join(""); return { value: Number(repr), repr }; } %}

# An integer, decimal, string, or boolean.
value -> integer  {% (d) => d[0] %}
       | decimal {% (d) => d[0] %}
       | string  {% (d) => d[0] %}
       | "true"  {% (d) => ({ value: true, repr: "true" }) %}
       | "false" {% (d) => ({ value: false, repr: "false" }) %}
	   | variable {% (d) => d[0] %}

#Comparison operators
comparisonOperator -> "==" {% () => "==" %}
                    | "!=" {% () => "!=" %}
                    | ">=" {% () => ">=" %}
                    | "<=" {% () => "<=" %}
                    | ">"  {% () => ">" %}
                    | "<"  {% () => "<" %}

## Topic part. Basically an id but with (optional) slashes.
topicName -> slashID:+     {% (d) => ({ value: d[0].join(""), repr: d[0].join("") }) %}
           | id slashID:*  {% (d) => ({ value: d[0] + d[1].join(""), repr: d[0] + d[1].join("") }) %}
           | quotedString  {% id %}
           | backtickName  {% id %}
slashID -> "/" id:?
  {% (d) => d.join("") %}

quotedString ->
  "\""
  (
    [^"\\]
    | "\\\\" {% d => "\\" %}
    | "\\\"" {% d => `"` %}
  ):*
  "\""
  {%
    d => ({
      value: d[1].join(''),
      repr: `"${d[1].join('').replace(/[\\"]/g, char => `\\${char}`)}"`
    })
  %}

# Name in backticks like `a.b`; a doubled backtick stands for one, backslashes are literal.
backtickName -> "`" ([^`] | "``" {% () => "`" %}):+ "`"
  {% (d) => { const value = d[1].join(""); return { value, repr: `\`${value.replace(/`/g, "``")}\`` }; } %}

## `messagePath` part.

# Multiple `messagePathElements`, optionally with an additional dot for autocomplete. When that
# extra dot is given, make sure to add an empty name field so the path will be marked as invalid,
# and the autocomplete is actually shown.
# Return type: `MessagePathPart[]`.
messagePath -> messagePathElement:* ".":? position
  {%
    (d) =>
      d[0]
        .reduce((acc, arr) => acc.concat(arr), [])
        .concat(d[1] ? [{ type: "name", name: "", repr: "", loc: { start: d[2] - 1, end: d[2] } }] : [])
  %}

# An element of the `messagePart`, of the form `field[10:20]{some_id==10}`.
# Multiple slices are not allowed (no 2d arrays in ROS).
# Return type: `MessagePathPart`.
messagePathElement ->
  "." name slice:? filter:? {% (d) => [d[1], d[2], d[3]].filter(x => x !== null) %}
  | filter {% id %}
  | logicFilter {% id %}
  | modifier {% id %}

# Name part is just an id, e.g. `field`.
name ->
  id position             {% (d, start) => ({ type: "name", name: d[0], repr: d[0], loc: { start, end: d[1] } }) %}
  | quotedString position {% (d, start) => ({ type: "name", name: d[0].value, repr: d[0].repr, loc: { start, end: d[1] } }) %}
  | backtickName position {% (d, start) => ({ type: "name", name: d[0].value, repr: d[0].repr, loc: { start, end: d[1] } }) %}

# Slice part; can be a single array index `[0]` or multiple `[0:10]`, or even infinite `[:]`.
sliceVal -> integer {% (d) => Number(d[0].value) %} | variable {% (d) => (d[0].value) %}
slice -> "[" sliceVal "]" position
            {% (d, start) => ({ type: "slice", start: d[1], end: d[1], loc: { start, end: d[3] } }) %}
       | "[" sliceVal:? ":" sliceVal:? "]" position
            {%
              (d, start) => ({
                type: "slice",
                start: d[1] === null ? 0 : d[1],
                end: d[3] === null ? Infinity : d[3],
                loc: { start, end: d[5] },
              })
            %}

# For now, filters only support simple "foo.bar.baz" paths, so we need a separate rule for this.
# TODO: it would be nice if filters supported arbitrary sub-paths, such as "/diagnostics{status[0].hardware_id=='bar'}".
simplePath -> id ("." id):* {% (d) => [d[0]].concat(d[1].map((d) => d[1])) %}

# Filter part; can be empty `{}` to allow for autocomplete. Can also be half-empty,
# like `{==0}`, also to allow for autocomplete.
filter -> "{" simplePath:? "}" position
            {%
              (d, loc) => ({
                type: "filter",
                path: d[1] || [],
                value: undefined,
                nameLoc: loc+1,
                valueLoc: loc+1,
                repr: (d[1] || []).join("."),
                loc: { start: loc, end: d[3] },
              })
            %}
        | "{" simplePath:? comparisonOperator value "}" position
            {%
              (d, loc) => ({
                type: "filter",
                path: d[1] || [],
                operator: d[2],
                value: d[3].value,
                nameLoc: loc+1,
                valueLoc: loc+1+(d[1] || []).join(".").length+d[2].length,
                repr: `${(d[1] || []).join(".")}${d[2]}${d[3].repr}`,
                loc: { start: loc, end: d[5] },
              })
            %}
        | "{" simplePath:? comparisonOperator enumName "}" position
            {%
              (d, loc) => ({
                type: "filter",
                path: d[1] || [],
                operator: d[2],
                value: d[3],
                isEnum: true,
                nameLoc: loc+1,
                valueLoc: loc+1+(d[1] || []).join(".").length+d[2].length,
                repr: `${(d[1] || []).join(".")}${d[2]}${d[3]}`,
                loc: { start: loc, end: d[5] },
              })
            %}

# Bare enum constant name like `MOVING`, case-sensitive. `true`, `false` and `null` are values.
enumName -> [a-zA-Z_] [a-zA-Z0-9_]:*
  {% (d, _loc, reject) => { const name = d[0] + d[1].join(""); return KEYWORDS.slice(0, 3).includes(name) ? reject : name; } %}

# Filter with `not`, `and`, `or` (in that precedence), parentheses or `null`, e.g.
# `{status=="ok" or not enabled}`. Spaces may go around comparison operators here. A bare field is a
# truth test. A single plain comparison like `{a==1}` is left to the rules above.
logicFilter -> "{" filterOr "}" position
  {%
    (d, start, reject) => {
      const f = d[1];
      if (f.logic == undefined && (f.operator == undefined || f.value !== null)) {
        // Unless spaced like `{a == 1}` or in parentheses, a plain comparison or bare field
        const head = f.path.join(".") + f.operator;
        const plain = f.operator == undefined || (f.repr.startsWith(head) && f.repr[head.length] !== " ");
        if (plain) {
          return reject;
        }
      }
      return { ...f, loc: { start, end: d[3] } };
    }
  %}

filterOr -> filterOr filterSpace "or" filterSpace filterAnd
              {% (d, loc) => logicFilter("or", [d[0], d[4]], d[0].repr + d[1] + "or" + d[3] + d[4].repr, loc) %}
          | filterAnd {% id %}

filterAnd -> filterAnd filterSpace "and" filterSpace filterNot
               {% (d, loc) => logicFilter("and", [d[0], d[4]], d[0].repr + d[1] + "and" + d[3] + d[4].repr, loc) %}
           | filterNot {% id %}

filterNot -> "not" filterSpace filterNot {% (d, loc) => logicFilter("not", [d[2]], "not" + d[1] + d[2].repr, loc) %}
           | filterAtom {% id %}

filterAtom -> simplePath filterSpace:? comparisonOperator filterSpace:? position filterValue
                {%
                  (d, loc) => ({
                    type: "filter",
                    path: d[0],
                    operator: d[2],
                    value: d[5].value,
                    ...(d[5].isEnum ? { isEnum: true } : {}),
                    nameLoc: loc,
                    valueLoc: d[4],
                    repr: d[0].join(".") + (d[1] ?? "") + d[2] + (d[3] ?? "") + d[5].repr,
                  })
                %}
            # A bare field, a truth test
            | simplePath
                {%
                  (d, loc, reject) =>
                    d[0].length === 1 && KEYWORDS.includes(d[0][0])
                      ? reject
                      : { type: "filter", path: d[0], nameLoc: loc, valueLoc: loc, repr: d[0].join(".") }
                %}
            | "(" filterSpace:? filterOr filterSpace:? ")"
                {% (d) => ({ ...d[2], repr: `(${d[1] ?? ""}${d[2].repr}${d[3] ?? ""})` }) %}

filterValue -> value {% id %}
             | enumName {% (d) => ({ value: d[0], repr: d[0], isEnum: true }) %}
             | "null" {% () => ({ value: null, repr: "null" }) %}

filterSpace -> " ":+ {% (d) => d[0].join("") %}

## Modifiers.
# Per-message modifier, e.g. `.@abs`, `.@mul(2, $scale)` or `.@product(width, height)`. The name may be
# empty to allow for autocomplete.
modifier -> ".@" id:? modifierArgs:? position
  {%
    (d, start) => {
      const name = d[1] || "";
      const args = d[2] || { args: [], repr: "" };
      return { type: "modifier", name, args: args.args, repr: name + args.repr, loc: { start, end: d[3] } };
    }
  %}

modifierArgs -> "(" _ modifierArg (_ "," _ modifierArg):* _ ")"
  {%
    (d) => {
      const all = [d[2], ...d[3].map((x) => x[3])];
      return { args: all.map((a) => a.value), repr: `(${all.map((a) => a.repr).join(", ")})` };
    }
  %}

# A number, a variable, a field path relative to the modified value, or a field of another topic
# like `/other/topic.data`.
modifierArg -> integer {% (d) => ({ value: Number(d[0].value), repr: d[0].repr }) %}
             | decimal {% id %}
             | variable {% id %}
             | simplePath
                {% (d, _loc, reject) => /^[0-9-]/.test(d[0][0]) ? reject : { value: d[0], repr: d[0].join(".") } %}
             | slashID:+ ("." id):+
                {%
                  (d) => {
                    const topicName = d[0].join("");
                    const path = d[1].map((x) => x[1]);
                    return { value: { topicName, path }, repr: [topicName, ...path].join(".") };
                  }
                %}

_ -> " ":* {% () => null %}

## Expressions, e.g. `/motor.commanded - /motor.measured` or `/imu.status == "ready"`.
# Parsed only when `main` fails, so every plain path keeps its meaning. Binary operators need
# spaces around them: `-` and `/` are also part of names.
# Return type: `MessagePathExpression`.
expressionMain -> _ expression _ {% (d) => d[1] %}

expression -> logicalOr {% id %}

# `not` binds looser than comparisons: `not /a.x == 1` is `not (/a.x == 1)`.
logicalOr -> logicalOr __ "or" __ logicalAnd {% (d) => ({ kind: "binary", op: "or", left: d[0], right: d[4] }) %}
           | logicalAnd {% id %}

logicalAnd -> logicalAnd __ "and" __ logicalNot {% (d) => ({ kind: "binary", op: "and", left: d[0], right: d[4] }) %}
            | logicalNot {% id %}

logicalNot -> "not" __ logicalNot {% (d) => ({ kind: "unary", op: "not", operand: d[2] }) %}
            | comparison {% id %}

comparison -> additive __ comparisonOperator __ additive
                {% (d) => ({ kind: "binary", op: d[2], left: d[0], right: d[4] }) %}
            # `x == null`: whether `x` is missing
            | additive __ ("==" | "!=") __ "null"
                {% (d) => ({ kind: "binary", op: d[2][0], left: d[0], right: { kind: "literal", value: null } }) %}
            | additive {% id %}

additive -> additive __ ("+" | "-") __ multiplicative
              {% (d) => ({ kind: "binary", op: d[2][0], left: d[0], right: d[4] }) %}
          | multiplicative {% id %}

multiplicative -> multiplicative __ ("*" | "/" | "%") __ unary
                    {% (d) => ({ kind: "binary", op: d[2][0], left: d[0], right: d[4] }) %}
                | unary {% id %}

# `-2 ** x` is `-(2 ** x)`; the exponent may be negative: `2 ** -1`.
unary -> ("-" | "+") _ unary {% (d) => ({ kind: "unary", op: d[0][0], operand: d[2] }) %}
       | power {% id %}

power -> primary __ "**" __ unary {% (d) => ({ kind: "binary", op: "**", left: d[0], right: d[4] }) %}
       | primary {% id %}

primary -> number {% (d) => ({ kind: "literal", value: d[0] }) %}
         | stringLiteral {% (d) => ({ kind: "literal", value: d[0] }) %}
         | "true" {% () => ({ kind: "literal", value: true }) %}
         | "false" {% () => ({ kind: "literal", value: false }) %}
         | variable {% (d) => ({ kind: "variable", ...d[0].value }) %}
         # `((a - b).@abs)` keeps its outer group (no modifiers), so the source up to `end` stays balanced
         | "(" _ expression _ ")" position modifier:*
             {%
               (d) =>
                 d[6].length === 0 && d[2].kind !== "modified"
                   ? d[2]
                   : { kind: "modified", expression: d[2], modifiers: d[6], end: d[5] }
             %}
         | expressionTopic position messagePath
             {%
               (d, start) => ({
                 kind: "path",
                 topicName: d[0].value,
                 topicNameRepr: d[0].repr,
                 topicLoc: { start, end: d[1] },
                 messagePath: d[2],
               })
             %}
         # `"/my topic".x`: a quoted topic needs a field, else it is a string
         | quotedString position messagePath
             {%
               (d, start, reject) =>
                 d[2].length === 0
                   ? reject
                   : {
                       kind: "path",
                       topicName: d[0].value,
                       topicNameRepr: d[0].repr,
                       topicLoc: { start, end: d[1] },
                       messagePath: d[2],
                     }
             %}

# The current offset: the end of what was just read. Nearley only gives rules their start.
position -> null {% (_d, loc) => loc %}

# A topic in an expression: `/a/b`, `a/b` (not a keyword or number), or `my topic` in backticks.
# Double quotes start a string unless a field follows, see `primary`.
expressionTopic -> slashID:+ {% (d) => ({ value: d[0].join(""), repr: d[0].join("") }) %}
                 | [a-zA-Z_] [a-zA-Z0-9_-]:* slashID:*
                     {%
                       (d, _loc, reject) => {
                         const head = d[0] + d[1].join("");
                         if (KEYWORDS.includes(head)) {
                           return reject;
                         }
                         const value = head + d[2].join("");
                         return { value, repr: value };
                       }
                     %}
                 | backtickName {% id %}

# Number literal: decimal (`1_000`, `0.5`, `.5`, `1e-6`), or integer in hex, binary or octal
# (`0xFF`, `0b1010`, `0o17`). Integers are exact bigints, the rest are floats.
number -> decimalDigits {% (d) => BigInt(d[0]) %}
        | decimalDigits:? "." [0-9] digitsTail exponent:?
            {% (d) => Number(`${d[0] ?? "0"}.${d[2]}${d[3]}${d[4] ?? ""}`) %}
        | decimalDigits exponent {% (d) => Number(d[0] + d[1]) %}
        | "0" [xX] [0-9a-fA-F] [0-9a-fA-F_]:* {% (d, _l, reject) => radixInteger("0x", d[2] + d[3].join(""), reject) %}
        | "0" [bB] [01] [01_]:* {% (d, _l, reject) => radixInteger("0b", d[2] + d[3].join(""), reject) %}
        | "0" [oO] [0-7] [0-7_]:* {% (d, _l, reject) => radixInteger("0o", d[2] + d[3].join(""), reject) %}

# Digits with `_` between them, no leading zeros: `0`, `12`, `1_000`.
decimalDigits -> "0" {% () => "0" %}
               | [1-9] digitsTail {% (d) => d[0] + d[1] %}
digitsTail -> ("_":? [0-9]):* {% (d) => d[0].map((x) => x[1]).join("") %}
exponent -> [eE] [+-]:? [0-9] digitsTail {% (d) => `e${d[1] ?? ""}${d[2]}${d[3]}` %}

# String literal in single or double quotes, with JSON-style escapes (also `\'`).
stringLiteral -> "\"" (doubleQuotedChar | escapedChar):* "\"" {% (d) => d[1].map((x) => x[0]).join("") %}
               | "'" (singleQuotedChar | escapedChar):* "'" {% (d) => d[1].map((x) => x[0]).join("") %}
doubleQuotedChar -> [^"\\\n] {% id %}
singleQuotedChar -> [^'\\\n] {% id %}
escapedChar -> "\\" [\\"'/bfnrt] {% (d) => ESCAPES[d[1]] %}
             | "\\u" [0-9a-fA-F] [0-9a-fA-F] [0-9a-fA-F] [0-9a-fA-F]
                 {% (d) => String.fromCharCode(parseInt(d.slice(1).join(""), 16)) %}

__ -> " ":+ {% () => null %}
