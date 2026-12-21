// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { parseMessagePath } from "@digitalis/message-path";
import { fillInGlobalVariablesInPath } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";

import { stringifyMessagePath } from "./stringifyRosPath";

describe("stringifyRosPath", () => {
  const paths = [
    "/some0/nice_topic.with[99].stuff[0]",
    "/some0/nice_topic.with[99].stuff[0].@derivative",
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
  ];
  it.each(paths)("returns original string for: %s", (str) => {
    expect(stringifyMessagePath(parseMessagePath(str)!)).toEqual(str);
  });

  it.each([
    { path: "/topic.foo[$num1].bar", expected: "/topic.foo[1].bar" },
    { path: "/topic.foo[$num1:$num2].bar", expected: "/topic.foo[1:2].bar" },
    { path: "/topic.foo{bar==$num1}.baz", expected: "/topic.foo{bar==1}.baz" },
    { path: "/topic.foo{bar==$str}.baz", expected: '/topic.foo{bar=="foo"}.baz' },
  ])("turns $path with variables into $expected", ({ path, expected }) => {
    // note: only string and number are currently supported by fillInGlobalVariablesInPath
    const globalVariables = { str: "foo", num1: 1, num2: 2 };
    expect(
      stringifyMessagePath(fillInGlobalVariablesInPath(parseMessagePath(path)!, globalVariables)),
    ).toEqual(expected);
  });

  it("writes compound filters from their current values, so a variable change shows", () => {
    const parsed = parseMessagePath("/topic.items[:]{id==$id and enabled}.value")!;
    const one = stringifyMessagePath(fillInGlobalVariablesInPath(parsed, { id: 1 }));
    const two = stringifyMessagePath(fillInGlobalVariablesInPath(parsed, { id: 2 }));
    expect(one).toEqual("/topic.items[:]{id==1 and enabled}.value");
    expect(two).toEqual("/topic.items[:]{id==2 and enabled}.value");
  });

  it.each([
    "/t{id==$id and enabled}.v",
    '/t{(a==1 or b=="x") and not c}.v',
    "/t{a==1 or (b==2 and c)}.v",
    "/t{not (a==1 or b!=null)}.v",
    "/t{a == 1 and (b and (c or d))}.v",
    "/t{a==1 or b==2 or c==3}.v",
    "/t{state==MOVING or not done}.v",
    "/t{x==null}.v",
  ])("keeps the meaning of %s", (path) => {
    const parsed = parseMessagePath(path)!;
    const reparsed = parseMessagePath(stringifyMessagePath(parsed));
    const semantics = (filter: unknown): unknown =>
      JSON.parse(
        JSON.stringify(filter, (key, value: unknown) =>
          ["repr", "nameLoc", "valueLoc", "startLoc"].includes(key)
            ? undefined
            : typeof value === "bigint"
              ? `${value}n`
              : value,
        ) ?? "null",
      );
    expect(semantics(reparsed?.messagePath)).toEqual(semantics(parsed.messagePath));
  });
});
