// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  evaluateExpression,
  forEachExpressionValue,
  expressionResultStructure,
  messagePathValues,
  topicArgsOf,
  topLevelFields,
} from "./expression";
import { messagePathSyntaxError, parseMessagePath } from "./parseMessagePath";
import { withoutRanges } from "./testing/withoutRanges";
import { MessagePathExpression } from "./types";

function expressionOf(path: string): MessagePathExpression {
  const part = parseMessagePath(path)?.messagePath[0];
  if (part?.type !== "expression") {
    throw new Error(`not an expression: ${path}`);
  }
  return part.expression;
}

function evaluate(path: string, message: unknown, other: Record<string, number> = {}): unknown {
  const parsed = parseMessagePath(path)!;
  return evaluateExpression(
    expressionOf(path),
    parsed.topicName,
    message,
    (arg) => other[[arg.topicName, ...arg.path].join(".")],
  );
}

// Expressions in the style of the newer message path syntax; all must parse
const CORPUS = [
  "/motor.commanded_speed - /motor.measured_speed",
  "/motor.commanded_speed - /motor.measured_speed <= 2",
  "/heading.degrees % 360",
  "(/imu.ranges[0] + $offset) / 2",
  "/plan.position.x[1:] - /plan.position.x[:-2]",
  '/imu.status == "ready"',
  "/imu.status != 'idle'",
  "/wheel.speed * 3.6 - /cmd.throttle",
  "- /a.x",
  "-(/a.x)",
  "+/a.x",
  "-2 ** /a.x",
  "/a.x ** -1",
  "/a.x ** 2 ** 3",
  "((/a.x))",
  "/a.x * 0xFF",
  "/a.x + 0b1010 + 0o17 + 0XfF_00",
  "/a.x * 1_000_000",
  "/a.x * 1e-6 + 2.5E+3 - .5 + 0.25",
  "/diagnostics.status[:]{level==2}.code - 1",
  "/a.`b.c` + `my topic`.`x``y`",
  "/a.b-c - /a.d",
  "a/b.c * 2",
  "/a.q.@rpy.yaw - /a.offset",
  "/a.x.@mul($k) + 1",
  "(/a.x - /a.y).@abs",
  "(/a.x - /a.y).@derivative",
  "(/a.x - /a.y).@derivative.@abs",
  '/a.name == "tab\\t \\"quoted\\" \\u00e9"',
  "/a.flag == true",
  "  /a.x - /a.y  ",
  "/a.x >= $limit",
  '"/my topic".x - /b.y',
  '/a.s == "/not a topic"',
  "/a.x > 1 and /a.y < 2 or not /a.flag",
  "not (/a.x == 1)",
  "/a.x == null",
  '/a.items[:]{s=="ok" or not (n > 1 and m==null)}.v * 2',
];

describe("expressions", () => {
  it.each(CORPUS)("parses %s", (path) => {
    expect(parseMessagePath(path)).toBeDefined();
  });

  it.each([
    "/a.x -/a.y", // operators need spaces on both sides
    "/a.x *2",
    "/a.x+ /a.y",
    "/a.x - /b.y[0:2]", // other topics only as plain fields and single indexes
    "/a.x - /b.y{z==1}",
    "/a.x - /b[0]",
    "/a.x - /b",
    "/a.x.@derivative - /a.y", // only constants with a time-series function
    "/a.x.@derivative - /a.y.@delta",
    "/a.x - ",
    "(/a.x - /a.y",
    "/a.x == true == false",
    "/a.x * 0x",
    "/a.x * 0x_1",
    "/a.x * 1__0",
    "/a.x * 01",
    "/a.x - and",
    "/a.x and",
  ])("rejects %s", (path) => {
    expect(parseMessagePath(path)).toBeUndefined();
  });

  it("keeps plain paths unchanged", () => {
    // Text that is also an expression still parses as the plain path it always was
    expect(withoutRanges(parseMessagePath("/a.b-c"))).toEqual({
      topicName: "/a",
      topicNameRepr: "/a",
      messagePath: [{ type: "name", name: "b-c", repr: "b-c" }],
      modifier: undefined,
    });
    expect(parseMessagePath("/a.x.@derivative")?.modifier).toBe("derivative");
    // Names may contain `-`, so a minus right before a topic is part of its name
    expect(parseMessagePath("-/a.x")?.topicName).toBe("-/a");
  });

  it("parses backtick-quoted names in plain paths", () => {
    expect(withoutRanges(parseMessagePath("`my topic`.`a.b`.`c``d`"))).toEqual({
      topicName: "my topic",
      topicNameRepr: "`my topic`",
      messagePath: [
        { type: "name", name: "a.b", repr: "`a.b`" },
        { type: "name", name: "c`d", repr: "`c``d`" },
      ],
      modifier: undefined,
    });
  });

  it("reads a path in parentheses as that path", () => {
    expect(withoutRanges(parseMessagePath(" (/a.x) "))).toEqual({
      topicName: "/a",
      topicNameRepr: "/a",
      messagePath: [{ type: "name", name: "x", repr: "x" }],
    });
  });

  it("builds the tree with precedence and associativity", () => {
    const path = (name: string) => ({
      kind: "path",
      topicName: "/a",
      topicNameRepr: "/a",
      messagePath: [{ type: "name", name, repr: name }],
    });
    expect(withoutRanges(expressionOf("/a.x + /a.y * /a.z"))).toEqual({
      kind: "binary",
      op: "+",
      left: path("x"),
      right: { kind: "binary", op: "*", left: path("y"), right: path("z") },
    });
    expect(expressionOf("/a.x - /a.y - /a.z")).toMatchObject({
      op: "-",
      left: { op: "-", left: path("x"), right: path("y") },
      right: path("z"),
    });
    expect(expressionOf("/a.x ** /a.y ** /a.z")).toMatchObject({
      op: "**",
      left: path("x"),
      right: { op: "**", left: path("y"), right: path("z") },
    });
    expect(expressionOf("-2 ** /a.x")).toMatchObject({
      kind: "unary",
      op: "-",
      operand: { kind: "binary", op: "**", left: { kind: "literal", value: 2n } },
    });
    expect(expressionOf("/a.x - /a.y < 2")).toMatchObject({
      op: "<",
      left: { op: "-" },
      right: { kind: "literal", value: 2n },
    });
  });

  it("reads number and string literals", () => {
    const literal = (text: string) =>
      (expressionOf(`/a.x == ${text}`) as { right: { value: unknown } }).right.value;
    expect(literal("0xFF")).toBe(255n);
    expect(literal("0b1010")).toBe(10n);
    expect(literal("0o17")).toBe(15n);
    expect(literal("1_000_000")).toBe(1000000n);
    expect(literal("123456789012345678901234567890")).toBe(123456789012345678901234567890n);
    expect(literal("1e-6")).toBe(1e-6);
    expect(literal(".5")).toBe(0.5);
    expect(literal("2.5E+3")).toBe(2500);
    expect(literal('"a\\"b"')).toBe('a"b');
    expect(literal("'it\\'s'")).toBe("it's");
    expect(literal('"\\u00e9\\n"')).toBe("é\n");
  });

  it("keeps the source text and a trailing time-series modifier", () => {
    const parsed = parseMessagePath(" (/a.x - /b.y).@derivative.@abs ")!;
    expect(parsed.topicName).toBe("/a");
    expect(parsed.topicNameRepr).toBe("");
    expect(parsed.modifier).toBe("derivative");
    expect(parsed.modifiersAfter).toMatchObject([{ name: "abs" }]);
    expect(parsed.messagePath).toMatchObject([
      { type: "expression", repr: "(/a.x - /b.y)", expression: { kind: "binary", op: "-" } },
    ]);
  });

  it("evaluates arithmetic on one message", () => {
    const message = { a: 7, b: 2, c: -30, big: 9007199254740993n, s: "ready" };
    expect(evaluate("/t.a - /t.b", message)).toBe(5);
    expect(evaluate("/t.a + /t.b * 3", message)).toBe(13);
    expect(evaluate("(/t.a + /t.b) * 3", message)).toBe(27);
    expect(evaluate("/t.a / /t.b", message)).toBe(3.5);
    expect(evaluate("/t.c % 360", message)).toBe(330);
    expect(evaluate("-/t.a ** 2", message)).toBe(-49);
    expect(evaluate("/t.b ** -1", message)).toBe(0.5);
    // Integers stay exact
    expect(evaluate("/t.big + 2", message)).toBe(9007199254740995n);
    expect(evaluate("/t.big + 0.5", message)).toBe(Number(9007199254740993n) + 0.5);
    expect(evaluate("/t.big / 2", message)).toBe(Number(9007199254740993n) / 2);
    expect(evaluate("/t.big ** 2", message)).toBe(9007199254740993n ** 2n);
    expect(evaluate("/t.a % 1e20", message)).toBe(7);
    expect(evaluate("/t.c % -360", message)).toBe(-30n);
    expect(evaluate("/t.big % -10", message)).toBe(-7n);
    // Huge exponents become floats instead of throwing
    expect(evaluate("/t.big ** 100000000000", message)).toBe(Infinity);
    expect(evaluate("/t.one ** 100000000000", { one: 1n })).toBe(1);
    // Integers over 64 bits are computed as floats, so work per message stays bounded
    expect(evaluate("(/t.big ** 64) ** 64", message)).toBe(Number(9007199254740993n ** 64n) ** 64);
    expect(evaluate("/t.big * /t.big * /t.big", message)).toBe(
      Number(9007199254740993n * 9007199254740993n) * Number(9007199254740993n),
    );
    expect(evaluate("/t.missing + 1", message)).toBeUndefined();
    expect(evaluate("/t.s + 1", message)).toBeUndefined();
  });

  it("compares a bigint and a float exactly", () => {
    const message = { count: 9007199254740993n };
    expect(evaluate("/t.count == 9007199254740992.0", message)).toBe(false);
    expect(evaluate("/t.count > 9007199254740992.0", message)).toBe(true);
    expect(evaluate("/t.count > 2.5", message)).toBe(true);
  });

  it("applies modifiers after an expression to the whole result, then gives each element", () => {
    const values = (path: string, message: unknown) => {
      const out: [unknown, number | undefined][] = [];
      forEachExpressionValue(
        parseMessagePath(path)!,
        message,
        undefined,
        undefined,
        (value, index) => out.push([value, index]),
      );
      return out;
    };
    expect(values("(/t.v[:] * 2).@max", { v: [2, 4] })).toEqual([[8, undefined]]);
    expect(values("(/t.v[:] * -1).@abs", { v: [2, 4] })).toEqual([
      [2, 0],
      [4, 1],
    ]);
  });

  it("keeps the outer group in the source of a nested modified expression", () => {
    const path = parseMessagePath("((/a.x - /a.y).@abs)")!;
    const [part] = path.messagePath;
    expect(part?.type === "expression" && part.repr).toBe("((/a.x - /a.y).@abs)");
    expect(path.messagePath).toHaveLength(1);
    expect(evaluate("((/a.x - /a.y).@abs)", { x: 1, y: 3 })).toBe(2);
  });

  it("evaluates comparisons", () => {
    const message = { a: 7, b: 2, s: "ready", flag: true, big: 3n };
    expect(evaluate('/t.s == "ready"', message)).toBe(true);
    expect(evaluate("/t.s != 'ready'", message)).toBe(false);
    expect(evaluate("/t.a - /t.b <= 5", message)).toBe(true);
    expect(evaluate("/t.a - /t.b < 5", message)).toBe(false);
    expect(evaluate("/t.flag == true", message)).toBe(true);
    expect(evaluate("/t.big == 3", message)).toBe(true);
    expect(evaluate("/t.big > 2.5", message)).toBe(true);
    // Different types compare to no value
    expect(evaluate('/t.a == "7"', message)).toBeUndefined();
    expect(evaluate("/t.flag < true", message)).toBeUndefined();
  });

  it("evaluates not, and, or and null checks", () => {
    const message = { a: 7, b: 0, flag: true, x: [1, 0] };
    expect(evaluate("/t.a > 5 and /t.flag", message)).toBe(true);
    expect(evaluate("/t.a > 9 or /t.b", message)).toBe(false);
    expect(evaluate("not /t.b", message)).toBe(true);
    // `not` binds looser than comparisons, `and` tighter than `or`
    expect(evaluate("not /t.a == 7", message)).toBe(false);
    expect(evaluate("/t.flag or /t.flag and /t.b", message)).toBe(true);
    expect(evaluate("not /t.x", message)).toEqual([false, true]);
    expect(evaluate("/t.missing == null", message)).toBe(true);
    expect(evaluate("/t.a != null", message)).toBe(true);
    expect(evaluate("/t.a == null", message)).toBe(false);
    // Strings and missing fields have no truth value
    expect(evaluate('/t.flag and "x"', message)).toBeUndefined();
    expect(evaluate("/t.flag and /t.missing", message)).toBeUndefined();
    expect(expressionResultStructure(expressionOf("not /t.a"))).toMatchObject({
      primitiveType: "bool",
    });
    expect(expressionResultStructure(expressionOf("/t.a or /t.b"))).toMatchObject({
      primitiveType: "bool",
    });
  });

  it("evaluates element-wise over slices and arrays", () => {
    const message = { x: [1, 4, 9, 16], y: new Float64Array([1, 2]) };
    expect(evaluate("/t.x[1:] - /t.x[:-2]", message)).toEqual([3, 5, 7]);
    expect(evaluate("/t.x[:] * 2", message)).toEqual([2, 8, 18, 32]);
    expect(evaluate("/t.y * 2", message)).toEqual([2, 4]);
    expect(evaluate("/t.x[0] + /t.x[-1]", message)).toBe(17);
    expect(evaluate("/t.x[:] - /t.y", message)).toBeUndefined(); // lengths differ
    expect(evaluate("-(/t.x[0:1])", message)).toEqual([-1, -4]);
  });

  it("applies filters, modifiers and variables in operands", () => {
    const message = {
      items: [
        { id: 1, v: 10 },
        { id: 2, v: 20 },
      ],
      q: { x: 0, y: 0, z: 0, w: 1 },
    };
    expect(evaluate("/t.items[:]{id==2}.v + 1", message)).toEqual([21]);
    expect(evaluate("/t.items[0].v.@mul(3) - 1", message)).toBe(29);
    expect(evaluate("(/t.items[0].v - /t.items[1].v).@abs * 2", message)).toBe(20);
    expect(evaluate("/t.q.@rpy.yaw + 1", message)).toBe(1);
    expect(evaluate("/t.items[:]{id==1 or v>15}.v + 1", message)).toEqual([11, 21]);
    expect(evaluate("/t.items[:]{not id==1}.v + 1", message)).toEqual([21]);
  });

  it("reads other topics like modifier arguments", () => {
    const path = "/a.x * 2 - /b.y.z";
    expect(evaluate(path, { x: 5 }, { "/b.y.z": 3 })).toBe(7);
    expect(evaluate("/a.x - /b.v[-1]", { x: 5 }, { "/b.v.-1": 1 })).toBe(4);
    expect(topicArgsOf(parseMessagePath("/a.x - /b.v[2].w")!)).toEqual([
      { topicName: "/b", path: ["v", 2, "w"] },
    ]);
    expect(evaluate(path, { x: 5 })).toBeUndefined();
    expect(evaluate('"/my topic".x - /b.y.z', { x: 5 }, { "/b.y.z": 3 })).toBe(2);
    expect(parseMessagePath('/b.x - "/my topic".x')?.topicName).toBe("/b");
    expect(topicArgsOf(parseMessagePath('/b.x - "/my topic".x')!)).toEqual([
      { topicName: "/my topic", path: ["x"] },
    ]);
    expect(topicArgsOf(parseMessagePath(path)!)).toEqual([{ topicName: "/b", path: ["y", "z"] }]);
    expect(topicArgsOf(parseMessagePath("(/a.x - /a.y).@sub(/c.v)")!)).toEqual([
      { topicName: "/c", path: ["v"] },
    ]);
  });

  it("knows the top-level fields a path reads", () => {
    const fields = (path: string) => topLevelFields(parseMessagePath(path)!);
    expect(fields("/a{mode==2 or not on}.x.y")).toEqual(["mode", "on", "x"]);
    expect(fields("/a.@norm")).toBeUndefined();
    expect(fields("/a{mode==2}")).toBeUndefined();
    expect(fields("/a.x.y - /a{mode==2}.z + /b.w")).toEqual(["x", "mode", "z"]);
    expect(fields("/a{mode==2 or not on}.z - 1")).toEqual(["mode", "on", "z"]);
    expect(fields("/a.@norm - 1")).toBeUndefined();
  });

  it("knows the structure of the result", () => {
    expect(expressionResultStructure(expressionOf("/a.x - 1"))).toMatchObject({
      primitiveType: "float64",
    });
    expect(expressionResultStructure(expressionOf("/a.x - 1 > 0"))).toMatchObject({
      primitiveType: "bool",
    });
  });

  it.each([
    ["/a.x - /a.y", undefined],
    ["/a.x", undefined],
    ["/a.x *2", "Put spaces around operators, like /a.x - /a.y"],
    ["/a.x==1", "Put spaces around operators, like /a.x - /a.y"],
    [
      "/a.x - /b.y[0:2]",
      "/b: fields of other topics than /a must be plain fields like /b.field or /b.values[0]",
    ],
    [
      "/a.x.@derivative - /a.y",
      "Only numbers can be combined with a time-series function. For fields, put it after all of them: (a - b).derivative()",
    ],
    [
      "/a.x.@derivative - /a.y.delta()",
      "Only one time-series function like .derivative() is allowed",
    ],
    [
      "/a.x.@derivative.y",
      "Only functions of one number may follow a time-series function like .derivative(), and only one is allowed (after .unwrap(), one more)",
    ],
    ["(/a.x - /a.y", '"(" is not closed'],
    ["/a.x -", "Incomplete path"],
    ["/a.x - #", 'Unexpected "#" at column 8'],
    ["/a.x - 1.e3", 'Unexpected "e" at column 10'],
    ["/a{x==1}.y - /a.z", undefined],
  ])("explains why %s does not parse", (path, error) => {
    expect(messagePathSyntaxError(path)?.message).toBe(error);
  });

  // «» are around the part that is wrong
  it.each([
    "/a.x «*»2",
    "/a.x«==»1",
    '/a{n=="x*y"}.b«*»2',
    '/a{n=="}*"}.b[«z»]',
    "/a{n=='}*' and m==1}.b[«z»]",
    "  /a.x «-»",
    "/a.x - «#»",
    "/a.x - «/b.y[0:2]»",
    "(/a.x - 1) - «/b.y{z==1}.w»",
    "/a.x«.@derivative» - /a.y",
    "/a.x.@derivative - /a.y«.delta()»",
    "/a.x.@derivative.«y»",
    "/a.x.@derivative«.@delta»",
    "(/a.x - 1).@derivative«.@delta»",
    "«(/a.x - /a.y»",
    "/a«[»",
    "/a.b«[0»",
    "/a.b«{x==1»",
    '/a.b{x==«"y»',
    "/a.x.@mul«(2»",
    '«"/a b»',
    "/a.x[0]«]»",
    '/a."b[c".x[«z»]',
    "nope «n»ope",
  ])("points at the problem in %s", (expected) => {
    const path = expected.replace(/[«»]/g, "");
    const start = expected.indexOf("«");
    expect(messagePathSyntaxError(path)?.loc).toEqual({ start, end: expected.indexOf("»") - 1 });
  });

  it.each([
    // Missing spaces
    ["/a.x*2", "/a.x * 2"],
    ["/a.x *2", "/a.x * 2"],
    ["/a.x-/b.y", "/a.x - /b.y"],
    ["/a.x -/b.y", "/a.x - /b.y"],
    ["/a.x/2", "/a.x / 2"],
    ["(/a.x + 1)/(/a.y + 1)", "(/a.x + 1) / (/a.y + 1)"],
    ["(/a.x + 1)*2", "(/a.x + 1) * 2"],
    ["/a.x>=5", "/a.x >= 5"],
    // Operators of other languages
    ["/a.x > 1 && /a.y > 1", "/a.x > 1 and /a.y > 1"],
    ["/a.x||/a.y", "/a.x or /a.y"],
    ["/a.x^2", "/a.x ** 2"],
    ["/a.x = 1", "/a.x == 1"],
    ["/a.b{id=5}.x", "/a.b{id==5}.x"],
    ["/a.b{id==5 && n==1}.x", "/a.b{id==5 and n==1}.x"],
    ["/a.x === 1", "/a.x == 1"],
    ["/a.x!==1", "/a.x != 1"],
    ["/a.x <> 1", "/a.x != 1"],
    ["/a.x =! 1", "/a.x != 1"],
    ["/a.x => 1", "/a.x >= 1"],
    ["/a.x =< 1", "/a.x <= 1"],
    ["/a.b{id=>5}.x", "/a.b{id>=5}.x"],
    ["/a.b{id===5}.x", "/a.b{id==5}.x"],
    // Function calls
    ["abs(/a.x)-2", "abs(/a.x) - 2"],
    ["abs(/a.x)*2", "abs(/a.x) * 2"],
    ["1/abs(/a.x)", "1 / abs(/a.x)"],
    ["/a.x.abs()/2", "/a.x.abs() / 2"],
  ])("knows how to fix %s", (path, expected) => {
    let fixed = path;
    for (let i = 0; i < 5 && messagePathSyntaxError(fixed); i++) {
      const { loc, fix } = messagePathSyntaxError(fixed)!;
      fixed = fixed.slice(0, loc!.start) + fix! + fixed.slice(loc!.end);
    }
    expect(fixed).toBe(expected);
    expect(parseMessagePath(expected)).toBeDefined();
  });

  it.each([
    // The field may be a number whose constant this is, so quotes may be wrong
    ["/a.s == READY", /^READY is not a topic/],
    ["/a.x - /b", /^Pick a field of \/b$/],
    ["/a.x - /b.", /^Pick a field of \/b$/],
  ])("says what to do about %s", (path, message) => {
    expect(messagePathSyntaxError(path)).toMatchObject({
      message: expect.stringMatching(message),
      loc: expect.anything(),
    });
    expect(messagePathSyntaxError(path)?.fix).toBeUndefined();
  });

  // Typing on makes these right, or something else is wrong
  it.each([
    "/a.x =",
    "/a.x = ",
    "/a.x*",
    "/a.x ===",
    "/a.x =~ 1",
    "/a.b{s=~'x'}.c",
    '/a.s == "x && y',
    "/a.x * -/b.y +",
    "/a.x - /b/c#",
    "/a.b{s=='a=b'}.c[",
  ])("has no fix for %s", (path) => {
    expect(messagePathSyntaxError(path)).toBeDefined();
    expect(messagePathSyntaxError(path)?.fix).toBeUndefined();
  });

  it("only offers fixes that end in a path that parses", () => {
    const valid = [
      "/a.x - /b.y",
      "(/a.x + 1) * 2 > 3 and /a.y != 4",
      '/a.s == "go" or not /a.x <= 1',
      "/a.b[:]{id==5 and n>=1}.x.@abs",
      "/a.b{s=='x'}.c / 2",
      "(/a.x - 1).@mul(2).@abs",
    ];
    const tokens =
      "= == === != !== =! => =< <> =~ ! ~ < > && || & | ^ ** * / % + - and or not ( ) { } [ ] . .@ , abs( AUTO 5".split(
        " ",
      );
    const mistakes = new Set<string>();
    for (const path of valid) {
      for (let at = 0; at <= path.length; at++) {
        mistakes.add(path.slice(0, at)); // unfinished
        mistakes.add(path.slice(0, at) + path.slice(at + 1));
        for (const token of tokens) {
          mistakes.add(path.slice(0, at) + token + path.slice(at));
          mistakes.add(path.slice(0, at) + token + path.slice(at + 1));
          mistakes.add(path.slice(0, at) + token + path.slice(at + 2));
        }
      }
      mistakes.add(path.replaceAll(" ", ""));
    }
    let fixed = 0;
    const broken: string[] = [];
    for (const mistake of mistakes) {
      let path = mistake;
      let steps = 0;
      for (; steps < 100; steps++) {
        const problem = messagePathSyntaxError(path);
        if (problem?.fix == undefined || !problem.loc) {
          break;
        }
        path = path.slice(0, problem.loc.start) + problem.fix + path.slice(problem.loc.end);
      }
      if (steps > 0) {
        fixed++;
        if (parseMessagePath(path) == undefined) {
          broken.push(`${mistake} became ${path}`);
        }
      }
    }
    expect(broken).toEqual([]);
    expect(fixed).toBeGreaterThan(1000);
  });

  it.each([
    ["/t.items[:].v + /t.items[:].w", [33]],
    ["/t.items[:].v.abs() + /t.items[:].w.abs()", [33]],
    ["/t.items[:].v.@abs + /t.items[:].w.@abs", [33]],
    ["(/t.items[:].v).@abs + (/t.items[:].w).@abs", [33]],
    ["/t.items[:].v.add(1) * /t.items[:].w", [120]],
    ["/t.items[:].p.x + /t.items[:].q.x", [10]],
    ["/t.items[:].l[0] + /t.items[:].w", [37]],
    ["hypot(/t.items[:].p.x, /t.items[:].q.x)", [Math.hypot(4, 6)]],
    ["/t.items[:].p.x != null", [true, false, true]],
    ["(/t.items[:].v * 1).@length", [2]],
    ["(/t.items[:].v * 1).@max", [3]],
    ["(/t.items[:].p.x * 1).@abs", [1, 4]],
    ["/t.items[:]{w>0}.p.x + /t.items[:]{w>0}.w", [34]],
    ["array(/t.items[:].p.x).length()", [2]],
  ])("keeps the values of %s with their items if a field is missing", (path, expected) => {
    const items = [
      { v: 1, p: { x: 1 } },
      { w: 20, q: { x: 2 } },
      { v: 3, w: 30, p: { x: 4 }, q: { x: 6 }, l: [7] },
    ];

    expect(messagePathValues(parseMessagePath(path)!, { items })).toEqual(expected);
  });

  it("gives no place for a problem of the whole path", () => {
    expect(messagePathSyntaxError("1 + 2")?.loc).toBeUndefined();
    expect(messagePathSyntaxError("  ")).toEqual({ message: "Incomplete path" });
  });
});
