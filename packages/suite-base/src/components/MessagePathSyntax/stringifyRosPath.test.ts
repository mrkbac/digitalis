// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { messagePathValues, parseMessagePath } from "@digitalis/message-path";
import { variablesWithFrames } from "@digitalis/suite-base/components/FrameTransforms/store";
import { fillInGlobalVariablesInPath } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";

import { filledInPathKey, stringifyMessagePath } from "./stringifyRosPath";

describe("stringifyRosPath", () => {
  const paths = [
    "/some0/nice_topic.with[99].stuff[0]",
    "/some0/nice_topic.with[99].stuff[0].derivative()",
    "/topic.yaw.unwrap().derivative().@abs",
    "some0/nice_topic.with[99].stuff[0]",
    "some_nice_topic",
    String.raw`"/foo/bar".baz`,
    String.raw`"\"".baz`,
    "/topic.foo[0].bar",
    "/topic.foo[1:3].bar",
    "/topic.foo[1:].bar",
    "/topic.foo[:10].bar",
    "/topic.foo[:].bar",
    "/topic.foo[$a].bar",
    "/topic.foo[$a:$b].bar",
    "/topic.foo[$a:5].bar",
    "/topic.foo[$a:].bar",
    '/topic.foo{bar=="baz"}.a{bar=="baz"}.b{bar==3}.c{bar==-1}.d{bar==false}.e[:]{bar.baz==true}',
    '/topic{foo=="bar"}{baz==2}.a[3].b{x=="y"}',
    "/topic.foo{bar==$}.a{bar.baz==$my_var_1}",
    "/topic.foo{x>5}.a{x<5}.b{x!=5}.c{x>=5}.d{x<=5}",
    "/topic.foo[:]{x - 1 < y * 2}.z",
    "/topic.foo[:]{(x - y).@abs < 3 and not @norm > 2}.z",
  ];
  it.each(paths)("returns original string for: %s", (str) => {
    expect(stringifyMessagePath(parseMessagePath(str)!)).toEqual(str);
  });

  it.each([
    { path: "/topic.foo[$num1].bar", expected: "/topic.foo[1].bar" },
    { path: "/topic.foo[$num1:$num2].bar", expected: "/topic.foo[1:2].bar" },
    { path: "/topic.foo{bar==$num1}.baz", expected: "/topic.foo{bar==1}.baz" },
    { path: "/topic.foo{x - $num1<$num2}.baz", expected: "/topic.foo{x - 1.0 < 2.0}.baz" },
    { path: "/topic.foo{bar==$str}.baz", expected: '/topic.foo{bar=="foo"}.baz' },
  ])("turns $path with variables into $expected", ({ path, expected }) => {
    // note: only string and number are currently supported by fillInGlobalVariablesInPath
    const globalVariables = { str: "foo", num1: 1, num2: 2 };
    expect(
      stringifyMessagePath(fillInGlobalVariablesInPath(parseMessagePath(path)!, globalVariables)),
    ).toEqual(expected);
  });

  it("keeps texts with escapes the same", () => {
    const filter = String.raw`/topic.items[:]{label == ("a\nb")}.id`;
    const path = parseMessagePath(filter)!;
    const again = parseMessagePath(stringifyMessagePath(path))!;
    const message = {
      items: [
        { label: "a\nb", id: 1 },
        { label: String.raw`a\nb`, id: 2 },
      ],
    };
    expect(messagePathValues(path, message)).toEqual([1]);
    expect(messagePathValues(again, message)).toEqual([1]);
  });

  it("writes compound filters from their current values, so a variable change shows", () => {
    const parsed = parseMessagePath("/topic.items[:]{id==$id and enabled}.value")!;
    const one = stringifyMessagePath(fillInGlobalVariablesInPath(parsed, { id: 1 }));
    const two = stringifyMessagePath(fillInGlobalVariablesInPath(parsed, { id: 2 }));
    expect(one).toEqual("/topic.items[:]{id==1 and enabled}.value");
    expect(two).toEqual("/topic.items[:]{id==2 and enabled}.value");
  });

  /** `value` without the parser's source positions; numbers and bigints compare by value */
  const semantics = (value: unknown): unknown =>
    JSON.parse(
      JSON.stringify(value, (key, item: unknown) =>
        [
          "repr",
          "loc",
          "topicLoc",
          "modifierLoc",
          "nameLoc",
          "valueLoc",
          "startLoc",
          "end",
        ].includes(key)
          ? undefined
          : typeof item === "bigint" || typeof item === "number"
            ? `#${String(Number.isInteger(item) ? BigInt(item) : item)}`
            : item,
      ) ?? "null",
    );

  it.each([
    "/t{id==$id and enabled}.v",
    '/t{(a==1 or b=="x") and not c}.v',
    "/t{a==1 or (b==2 and c)}.v",
    "/t{not (a==1 or b!=null)}.v",
    "/t{a == 1 and (b and (c or d))}.v",
    "/t{a==1 or b==2 or c==3}.v",
    "/t{state==MOVING or not done}.v",
    "/t{x==null}.v",
    "/t{x==0.0000001 and on}.v",
    "/t{x==-0.0000123 and on}.v",
    "/t{x==123456789012345678901234567890 and on}.v",
    "/t{x==-9007199254740993 and on}.v",
    "/t{x==123456789012345678901.5 and on}.v",
    `/t{label=='a"b' and on}.v`,
    `/t{label=="it's" and on}.v`,
    String.raw`/t{label=="a\b" and on}.v`,
    "/t{x==0.0000001}.v",
    `/t{label=='a"b'}.v`,
    "/a.x - (/a.y - /a.z)",
    "(/a.x + 1) * 2 % 3",
    "-(/a.x ** 2)",
    "-(/a.x)",
    "-$k * /a.x",
    "(-2) ** /a.x",
    "2 ** -/a.x",
    "not /a.ok and /a.x > 1 or /a.y == null",
    "not (/a.ok or /a.b) and (/a.x == 1) == true",
    "(/a.x - /a.y).@abs * 2",
    "(/a.x - /a.y).@abs",
    "(/a.x - /a.y).@derivative",
    String.raw`/a.s == 'it\'s "q"\n'`,
    "/a.x * 0.0000001 + 1e21 - 0x10",
    "/a.x.derivative() * 3.6 > $k",
    "(/a.x - 1).unwrap().delta().abs() + 1",
    "hypot(/a.x, abs(/a.y)).degrees() ** 2",
    "array(/a.items[:]{x>1}.y).sum() - [1, 2, /a.x][0]",
    'concat("a", /a.s).upper()',
    "2 * 4",
    "(2).add(1)",
    '/a.items[:]{.norm()<2 and name.contains("x\\n")}[0].rpy().yaw',
    "/a{`my field`==1 and `null`>2}.`a b`",
    "/a.items[:]{abs(x) > 1}.y",
    "/a.items[:]{.norm() - x<1}.y",
    "/a.items[:]{not id==1 or id==$id}.v * $k + `my topic`.x",
  ])("keeps the meaning of %s", (path) => {
    const parsed = parseMessagePath(path)!;
    const reparsed = parseMessagePath(stringifyMessagePath(parsed));
    expect(semantics(reparsed)).toEqual(semantics(parsed));
  });

  it.each([
    { variables: { x: 0.0000001 }, expected: "/t{a==1e-7 and b==1e-7}.v" },
    { variables: { x: 1e21 }, expected: "/t{a==1e-7 and b==1000000000000000000000}.v" },
    { variables: { x: -1.5e-9 }, expected: "/t{a==1e-7 and b==-1.5e-9}.v" },
    { variables: { x: `a"b` }, expected: String.raw`/t{a==1e-7 and b=="a\"b"}.v` },
    { variables: { x: "it's" }, expected: `/t{a==1e-7 and b=="it's"}.v` },
  ])("writes filled-in variables so they parse back: $expected", ({ variables, expected }) => {
    const parsed = parseMessagePath("/t{a==0.0000001 and b==$x}.v")!;
    const filled = fillInGlobalVariablesInPath(parsed, variables);
    const text = stringifyMessagePath(filled);
    expect(text).toEqual(expected);
    expect(semantics(parseMessagePath(text))).toEqual(semantics(filled));
  });

  it("writes modifiers and enum names so that a different path is a different text", () => {
    const write = (path: string, variables: Record<string, number>) =>
      stringifyMessagePath(fillInGlobalVariablesInPath(parseMessagePath(path)!, variables));
    expect(write("/a.x.@mul($k)", { k: 2 })).toEqual("/a.x.@mul(2)");
    expect(write("/a.x.@derivative.@add(y.z, $k)", { k: 2 })).toEqual(
      "/a.x.derivative().@add(y.z, 2)",
    );
    expect(write("(/a.x - 1).@sub(/b.v.x, $k)", {})).toEqual("(/a.x - 1).@sub(/b.v.x, NaN)");
    expect(write("/a.p[:]{@norm<$k}{x.@abs>=1 and y.@sub($k)<2}.z", { k: 2 })).toEqual(
      "/a.p[:]{@norm<2}{x.@abs>=1 and y.@sub(2)<2}.z",
    );
    expect(write("/a{mode==AUTO}.x", {})).toEqual("/a{mode==AUTO}.x");
    expect(write('/a{mode=="AUTO"}.x', {})).toEqual('/a{mode=="AUTO"}.x');
  });

  it("writes expressions from their current values, so a variable change shows", () => {
    const parsed = parseMessagePath("/a.items[:]{id==$id and on}.v * $k")!;
    const write = (variables: Record<string, number>) =>
      stringifyMessagePath(fillInGlobalVariablesInPath(parsed, variables));
    expect(write({ id: 1, k: 2 })).toEqual("/a.items[:]{id==1 and on}.v * 2.0");
    expect(write({ id: 2, k: 2 })).toEqual("/a.items[:]{id==2 and on}.v * 2.0");
    expect(write({ id: 1, k: -2 })).toEqual("/a.items[:]{id==1 and on}.v * -2.0");
    expect(
      stringifyMessagePath(fillInGlobalVariablesInPath(parseMessagePath("$k ** /a.x")!, { k: -2 })),
    ).toEqual("(-2.0) ** /a.x");
    expect(
      stringifyMessagePath(fillInGlobalVariablesInPath(parseMessagePath("-$k * /a.x")!, { k: -2 })),
    ).toEqual("- -2.0 * /a.x");
  });

  it("gives a path another key with other transforms only if it uses them", () => {
    const keyOf = (path: string, version: number) =>
      filledInPathKey(
        fillInGlobalVariablesInPath(
          parseMessagePath(path)!,
          variablesWithFrames({}, { version, find: () => undefined }),
        ),
      );
    expect(keyOf('/a.p.@in("map").x', 1)).toBe(keyOf('/a.p.@in("map").x', 1));
    expect(keyOf('/a.p.@in("map").x', 1)).not.toBe(keyOf('/a.p.@in("map").x', 2));
    expect(keyOf("/a.p.x", 1)).toBe(keyOf("/a.p.x", 2));
  });
});
