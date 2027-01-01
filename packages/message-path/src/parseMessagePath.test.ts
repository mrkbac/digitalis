// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { topicArgsOf } from "./expression";
import {
  expressionPaths,
  messagePathSyntaxError,
  parseMessagePath as parseWithRanges,
  pathRange,
  quoteTopicNameIfNeeded,
} from "./parseMessagePath";
import * as parser from "./parser";
import { withoutRanges } from "./testing/withoutRanges";
import { OperatorType } from "./types";

vi.mock("./parser", { spy: true });

const parseMessagePath = (path: string) => withoutRanges(parseWithRanges(path));

describe("parseRosPath", () => {
  const equal: OperatorType = "==";
  const notEqual: OperatorType = "!=";
  const greaterThan: OperatorType = ">=";

  it("parses valid strings", () => {
    expect(parseMessagePath("/some0/nice_topic.with[99].stuff[0]")).toEqual({
      topicName: "/some0/nice_topic",
      topicNameRepr: "/some0/nice_topic",
      messagePath: [
        { type: "name", name: "with", repr: "with" },
        { type: "slice", start: 99, end: 99 },
        { type: "name", name: "stuff", repr: "stuff" },
        { type: "slice", start: 0, end: 0 },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/some0/nice_topic.with[99].stuff[0].@derivative")).toEqual({
      topicName: "/some0/nice_topic",
      topicNameRepr: "/some0/nice_topic",
      messagePath: [
        { type: "name", name: "with", repr: "with" },
        { type: "slice", start: 99, end: 99 },
        { type: "name", name: "stuff", repr: "stuff" },
        { type: "slice", start: 0, end: 0 },
      ],
      modifier: "derivative",
    });
    expect(parseMessagePath("some0/nice_topic.with[99].stuff[0]")).toEqual({
      topicName: "some0/nice_topic",
      topicNameRepr: "some0/nice_topic",
      messagePath: [
        { type: "name", name: "with", repr: "with" },
        { type: "slice", start: 99, end: 99 },
        { type: "name", name: "stuff", repr: "stuff" },
        { type: "slice", start: 0, end: 0 },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("some_nice_topic")).toEqual({
      topicName: "some_nice_topic",
      topicNameRepr: "some_nice_topic",
      messagePath: [],
      modifier: undefined,
    });
  });

  it("parses quoted topic and field names with escapes", () => {
    expect(parseMessagePath(String.raw`"/foo/bar".baz`)).toEqual({
      topicName: "/foo/bar",
      topicNameRepr: String.raw`"/foo/bar"`,
      messagePath: [{ type: "name", name: "baz", repr: "baz" }],
      modifier: undefined,
    });
    expect(parseMessagePath(String.raw`"\"/foo/bar\"".baz`)).toEqual({
      topicName: `"/foo/bar"`,
      topicNameRepr: String.raw`"\"/foo/bar\""`,
      messagePath: [{ type: "name", name: "baz", repr: "baz" }],
      modifier: undefined,
    });
    expect(parseMessagePath(String.raw`"\"".baz`)).toEqual({
      topicName: `"`,
      topicNameRepr: String.raw`"\""`,
      messagePath: [{ type: "name", name: "baz", repr: "baz" }],
      modifier: undefined,
    });
    expect(parseMessagePath(String.raw`"\\".baz`)).toEqual({
      topicName: "\\",
      topicNameRepr: String.raw`"\\"`,
      messagePath: [{ type: "name", name: "baz", repr: "baz" }],
      modifier: undefined,
    });
    expect(parseMessagePath(String.raw`"\\a".baz`)).toEqual({
      topicName: "\\a",
      topicNameRepr: String.raw`"\\a"`,
      messagePath: [{ type: "name", name: "baz", repr: "baz" }],
      modifier: undefined,
    });
    expect(parseMessagePath(String.raw`/foo."/foo/bar".baz`)).toEqual({
      topicName: "/foo",
      topicNameRepr: "/foo",
      messagePath: [
        { type: "name", name: "/foo/bar", repr: String.raw`"/foo/bar"` },
        { type: "name", name: "baz", repr: "baz" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath(String.raw`/foo."\"/foo/bar\"".baz`)).toEqual({
      topicName: "/foo",
      topicNameRepr: "/foo",
      messagePath: [
        { type: "name", name: `"/foo/bar"`, repr: String.raw`"\"/foo/bar\""` },
        { type: "name", name: "baz", repr: "baz" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath(String.raw`/foo."\"".baz`)).toEqual({
      topicName: "/foo",
      topicNameRepr: "/foo",
      messagePath: [
        { type: "name", name: `"`, repr: String.raw`"\""` },
        { type: "name", name: "baz", repr: "baz" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath(String.raw`/foo."\\".baz`)).toEqual({
      topicName: "/foo",
      topicNameRepr: "/foo",
      messagePath: [
        { type: "name", name: "\\", repr: String.raw`"\\"` },
        { type: "name", name: "baz", repr: "baz" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath(String.raw`/foo."\\a".baz`)).toEqual({
      topicName: "/foo",
      topicNameRepr: "/foo",
      messagePath: [
        { type: "name", name: "\\a", repr: String.raw`"\\a"` },
        { type: "name", name: "baz", repr: "baz" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath(String.raw`""".baz`)).toBeUndefined();
    expect(parseMessagePath(String.raw`"\a".baz`)).toBeUndefined();
    expect(parseMessagePath(String.raw`"\".baz`)).toBeUndefined();
    expect(parseMessagePath(String.raw`"x.baz`)).toBeUndefined();
    expect(parseMessagePath(String.raw`/foo.""".baz`)).toBeUndefined();
    expect(parseMessagePath(String.raw`/foo."\a".baz`)).toBeUndefined();
    expect(parseMessagePath(String.raw`/foo."\".baz`)).toBeUndefined();
    expect(parseMessagePath(String.raw`/foo."x.baz`)).toBeUndefined();
  });

  it("parses slices", () => {
    expect(parseMessagePath("/topic.foo[0].bar")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        { type: "slice", start: 0, end: 0 },
        { type: "name", name: "bar", repr: "bar" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo[1:3].bar")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        { type: "slice", start: 1, end: 3 },
        { type: "name", name: "bar", repr: "bar" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo[1:].bar")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        { type: "slice", start: 1, end: Infinity },
        { type: "name", name: "bar", repr: "bar" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo[:10].bar")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        { type: "slice", start: 0, end: 10 },
        { type: "name", name: "bar", repr: "bar" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo[:].bar")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        { type: "slice", start: 0, end: Infinity },
        { type: "name", name: "bar", repr: "bar" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo[$a].bar")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        {
          type: "slice",
          start: { variableName: "a", startLoc: "/topic.foo[".length },
          end: { variableName: "a", startLoc: "/topic.foo[".length },
        },
        { type: "name", name: "bar", repr: "bar" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo[$a:$b].bar")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        {
          type: "slice",
          start: { variableName: "a", startLoc: "/topic.foo[".length },
          end: { variableName: "b", startLoc: "/topic.foo[$a:".length },
        },
        { type: "name", name: "bar", repr: "bar" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo[$a:].bar")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        {
          type: "slice",
          start: { variableName: "a", startLoc: "/topic.foo[".length },
          end: Infinity,
        },
        { type: "name", name: "bar", repr: "bar" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo[$a:5].bar")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        { type: "slice", start: { variableName: "a", startLoc: "/topic.foo[".length }, end: 5 },
        { type: "name", name: "bar", repr: "bar" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo[:$b].bar")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        { type: "slice", start: 0, end: { variableName: "b", startLoc: "/topic.foo[:".length } },
        { type: "name", name: "bar", repr: "bar" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo[2:$b].bar")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        { type: "slice", start: 2, end: { variableName: "b", startLoc: "/topic.foo[2:".length } },
        { type: "name", name: "bar", repr: "bar" },
      ],
      modifier: undefined,
    });
  });

  it("parses filters", () => {
    expect(
      parseMessagePath(
        `/topic.foo{bar${equal}'baz'}.a{bar${notEqual}"baz"}.b{bar${greaterThan}3}.c{bar${equal}-1}.d{bar${equal}false}.e[:]{bar.baz${equal}true}`,
      ),
    ).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        {
          type: "filter",
          path: ["bar"],
          value: "baz",
          nameLoc: `/topic.foo{`.length,
          valueLoc: `/topic.foo{bar${equal}`.length,
          repr: `bar${equal}'baz'`,
          operator: equal,
        },
        { type: "name", name: "a", repr: "a" },
        {
          type: "filter",
          path: ["bar"],
          value: "baz",
          nameLoc: `/topic.foo{bar${equal}'baz'}.a{`.length,
          valueLoc: `/topic.foo{bar${equal}'baz'}.a{bar${notEqual}`.length,
          repr: `bar${notEqual}"baz"`,
          operator: notEqual,
        },
        { type: "name", name: "b", repr: "b" },
        {
          type: "filter",
          path: ["bar"],
          value: 3n,
          nameLoc: `/topic.foo{bar${equal}'baz'}.a{bar${notEqual}"baz"}.b{`.length,
          valueLoc: `/topic.foo{bar${equal}'baz'}.a{bar${notEqual}"baz"}.b{bar${greaterThan}`
            .length,
          repr: `bar${greaterThan}3`,
          operator: greaterThan,
        },
        { type: "name", name: "c", repr: "c" },
        {
          type: "filter",
          path: ["bar"],
          value: -1n,
          nameLoc: `/topic.foo{bar${equal}'baz'}.a{bar${notEqual}"baz"}.b{bar${greaterThan}3}.c{`
            .length,
          valueLoc:
            `/topic.foo{bar${equal}'baz'}.a{bar${notEqual}"baz"}.b{bar${greaterThan}3}.c{bar${equal}`
              .length,
          repr: `bar${equal}-1`,
          operator: equal,
        },
        { type: "name", name: "d", repr: "d" },
        {
          type: "filter",
          path: ["bar"],
          value: false,
          nameLoc:
            `/topic.foo{bar${equal}'baz'}.a{bar${notEqual}"baz"}.b{bar${greaterThan}3}.c{bar${equal}-1}.d{`
              .length,
          valueLoc:
            `/topic.foo{bar${equal}'baz'}.a{bar${notEqual}"baz"}.b{bar${greaterThan}3}.c{bar${equal}-1}.d{bar${equal}`
              .length,
          repr: `bar${equal}false`,
          operator: equal,
        },
        { type: "name", name: "e", repr: "e" },
        { type: "slice", start: 0, end: Infinity },
        {
          type: "filter",
          path: ["bar", "baz"],
          value: true,
          nameLoc:
            `/topic.foo{bar${equal}'baz'}.a{bar${notEqual}"baz"}.b{bar${greaterThan}3}.c{bar${equal}-1}.d{bar${equal}false}.e[:]{`
              .length,
          valueLoc:
            `/topic.foo{bar${equal}'baz'}.a{bar${notEqual}"baz"}.b{bar${greaterThan}3}.c{bar${equal}-1}.d{bar${equal}false}.e[:]{bar.baz${equal}`
              .length,
          repr: `bar.baz${equal}true`,
          operator: equal,
        },
      ],
      modifier: undefined,
    });
  });

  it("parses filters on top level topic", () => {
    expect(
      parseMessagePath(`/topic{foo${equal}'bar'}{baz${notEqual}2}.a[3].b{x${greaterThan}'y'}`),
    ).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        {
          type: "filter",
          path: ["foo"],
          value: "bar",
          nameLoc: "/topic{".length,
          valueLoc: "/topic{foo==".length,
          repr: `foo${equal}'bar'`,
          operator: equal,
        },
        {
          type: "filter",
          path: ["baz"],
          value: 2n,
          nameLoc: `/topic{foo${equal}'bar'}{`.length,
          valueLoc: `/topic{foo${equal}'bar'}{baz${notEqual}`.length,
          repr: `baz${notEqual}2`,
          operator: notEqual,
        },
        { type: "name", name: "a", repr: "a" },
        { type: "slice", start: 3, end: 3 },
        { type: "name", name: "b", repr: "b" },
        {
          type: "filter",
          path: ["x"],
          value: "y",
          nameLoc: `/topic{foo${equal}'bar'}{baz${notEqual}2}.a[3].b{`.length,
          valueLoc: `/topic{foo${equal}'bar'}{baz${notEqual}2}.a[3].b{x${greaterThan}`.length,
          repr: `x${greaterThan}'y'`,
          operator: greaterThan,
        },
      ],
      modifier: undefined,
    });
  });

  it("parses filters with global variables", () => {
    expect(parseMessagePath(`/topic.foo{bar${equal}$}.a{bar${notEqual}$my_var_1}`)).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        {
          type: "filter",
          path: ["bar"],
          value: { variableName: "", startLoc: "/topic.foo{bar==".length },
          nameLoc: `/topic.foo{`.length,
          valueLoc: `/topic.foo{bar${equal}`.length,
          repr: `bar==$`,
          operator: equal,
        },
        { type: "name", name: "a", repr: "a" },
        {
          type: "filter",
          path: ["bar"],
          value: { variableName: "my_var_1", startLoc: "/topic.foo{bar==$}.a{bar==".length },
          nameLoc: `/topic.foo{bar${equal}$}.a{`.length,
          valueLoc: `/topic.foo{bar${equal}$}.a{bar${notEqual}`.length,
          repr: `bar${notEqual}$my_var_1`,
          operator: notEqual,
        },
      ],
      modifier: undefined,
    });
  });

  it("parses unfinished strings", () => {
    expect(parseMessagePath("/")).toEqual({
      topicName: "/",
      topicNameRepr: "/",
      messagePath: [],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [{ type: "name", name: "", repr: "" }],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.hi.")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "hi", repr: "hi" },
        { type: "name", name: "", repr: "" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.hi.@")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "hi", repr: "hi" },
        { type: "modifier", name: "", args: [], repr: "" },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo{}")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        {
          type: "filter",
          path: [],
          value: undefined,
          nameLoc: "/topic.foo{".length,
          valueLoc: "/topic.foo{".length,
          repr: "",
        },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo{bar}")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        {
          type: "filter",
          path: ["bar"],
          value: undefined,
          nameLoc: "/topic.foo{".length,
          valueLoc: "/topic.foo{".length,
          repr: "bar",
        },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo{==1}")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        {
          type: "filter",
          path: [],
          value: 1n,
          nameLoc: "/topic.foo{".length,
          valueLoc: "/topic.foo{==".length,
          repr: "==1",
          operator: "==",
        },
      ],
      modifier: undefined,
    });
    expect(parseMessagePath("/topic.foo{==-3}")).toEqual({
      topicName: "/topic",
      topicNameRepr: "/topic",
      messagePath: [
        { type: "name", name: "foo", repr: "foo" },
        {
          type: "filter",
          path: [],
          value: -3n,
          nameLoc: "/topic.foo{".length,
          valueLoc: "/topic.foo{==".length,
          repr: "==-3",
          operator: "==",
        },
      ],
      modifier: undefined,
    });
  });

  it("parses simple valid strings", () => {
    expect(parseMessagePath("blah")).toBeDefined();
    expect(parseMessagePath("100")).toBeDefined();
    expect(parseMessagePath("blah.blah")).toBeDefined();
  });

  it("parses chained modifiers with arguments", () => {
    expect(parseMessagePath("/t.a.@mul(2, $scale).@add(-1.5).@rpy.yaw")?.messagePath).toEqual([
      { type: "name", name: "a", repr: "a" },
      {
        type: "modifier",
        name: "mul",
        args: [2, { variableName: "scale", startLoc: 13 }],
        repr: "mul(2, $scale)",
      },
      { type: "modifier", name: "add", args: [-1.5], repr: "add(-1.5)" },
      { type: "modifier", name: "rpy", args: [], repr: "rpy" },
      { type: "name", name: "yaw", repr: "yaw" },
    ]);
    expect(parseMessagePath("/img.@product(width,shape.height)")?.messagePath).toEqual([
      {
        type: "modifier",
        name: "product",
        args: [["width"], ["shape", "height"]],
        repr: "product(width, shape.height)",
      },
    ]);
  });

  it("parses fields of other topics as modifier arguments", () => {
    const parsed = parseMessagePath("/cmd.data.@sub(/sensor/req.data, 1, /other.a.b)");
    expect(parsed?.messagePath).toEqual([
      { type: "name", name: "data", repr: "data" },
      {
        type: "modifier",
        name: "sub",
        args: [
          { topicName: "/sensor/req", path: ["data"] },
          1,
          { topicName: "/other", path: ["a", "b"] },
        ],
        repr: "sub(/sensor/req.data, 1, /other.a.b)",
      },
    ]);
    expect(topicArgsOf(parsed!)).toEqual([
      { topicName: "/sensor/req", path: ["data"] },
      { topicName: "/other", path: ["a", "b"] },
    ]);
    // a topic alone is a message, not a number
    expect(parseMessagePath("/cmd.data.@sub(/sensor/req)")).toBeUndefined();
  });

  it("parses filters on modifier results and decimal filter values", () => {
    expect(parseMessagePath("/t.v[:]{c>0.5}.@norm{<=-2.25}")?.messagePath).toEqual([
      { type: "name", name: "v", repr: "v" },
      { type: "slice", start: 0, end: Infinity },
      expect.objectContaining({ path: ["c"], operator: ">", value: 0.5, repr: "c>0.5" }),
      { type: "modifier", name: "norm", args: [], repr: "norm" },
      expect.objectContaining({ path: [], operator: "<=", value: -2.25, repr: "<=-2.25" }),
    ]);
  });

  it("moves a time-series modifier and the modifiers after it out of `messagePath`", () => {
    expect(parseMessagePath("/t.a.@abs.@delta")).toEqual({
      topicName: "/t",
      topicNameRepr: "/t",
      messagePath: [
        { type: "name", name: "a", repr: "a" },
        { type: "modifier", name: "abs", args: [], repr: "abs" },
      ],
      modifier: "delta",
    });
    expect(parseMessagePath("/odom.orientation.@rpy.yaw.@derivative.@abs")).toEqual({
      topicName: "/odom",
      topicNameRepr: "/odom",
      messagePath: [
        { type: "name", name: "orientation", repr: "orientation" },
        { type: "modifier", name: "rpy", args: [], repr: "rpy" },
        { type: "name", name: "yaw", repr: "yaw" },
      ],
      modifier: "derivative",
      modifiersAfter: [{ type: "modifier", name: "abs", args: [], repr: "abs" }],
    });
  });

  it("parses unwrap before another time-series modifier", () => {
    expect(parseMessagePath("/t.a.@unwrap.@derivative.@abs")).toEqual({
      topicName: "/t",
      topicNameRepr: "/t",
      messagePath: [{ type: "name", name: "a", repr: "a" }],
      modifier: "derivative",
      unwrapFirst: true,
      modifiersAfter: [{ type: "modifier", name: "abs", args: [], repr: "abs" }],
    });
    expect(parseMessagePath("/t.a.@unwrap")?.modifier).toBe("unwrap");
    expect(parseMessagePath("/t.a.@unwrap.@unwrap")).toBeUndefined();
    expect(parseMessagePath("/t.a.@delta.@unwrap")).toBeUndefined();
    expect(parseMessagePath("/t.a.@unwrap.@delta.@integral")).toBeUndefined();
  });

  it("allows only one time-series modifier, followed only by modifiers", () => {
    expect(parseMessagePath("/t.a.@delta.@integral")).toBeUndefined();
    expect(parseMessagePath("/t.a.@delta.b")).toBeUndefined();
    expect(parseMessagePath("/t.a.@delta{>0}")).toBeUndefined();
    expect(parseMessagePath("/t.a.@@delta")).toBeUndefined();
  });

  it("parses bare enum names in filters", () => {
    expect(parseMessagePath("/t{status==MOVING}")?.messagePath).toEqual([
      expect.objectContaining({
        path: ["status"],
        operator: "==",
        value: "MOVING",
        isEnum: true,
        repr: "status==MOVING",
      }),
    ]);
    // Quoted strings and booleans are never enum names
    expect(parseMessagePath('/t{status=="MOVING"}')?.messagePath[0]).not.toHaveProperty("isEnum");
    expect(parseMessagePath("/t{ok==true}")?.messagePath[0]).toEqual(
      expect.objectContaining({ value: true }),
    );
    expect(parseMessagePath("/t{ok==true}")?.messagePath[0]).not.toHaveProperty("isEnum");
  });

  it("parses not, and, or, parentheses and null in filters", () => {
    const filter = (path: string) => parseMessagePath(path)?.messagePath.at(-1);
    const leaf = (name: string, value: unknown) => expect.objectContaining({ path: [name], value });
    // `not` binds tighter than `and`, `and` tighter than `or`
    expect(filter("/t.items[:]{a==1 or b==2 and not c}")).toEqual({
      type: "filter",
      path: [],
      nameLoc: 12,
      valueLoc: 12,
      repr: "a==1 or b==2 and not c",
      logic: {
        op: "or",
        operands: [
          leaf("a", 1n),
          expect.objectContaining({
            logic: {
              op: "and",
              operands: [
                leaf("b", 2n),
                expect.objectContaining({
                  logic: {
                    op: "not",
                    operands: [
                      { type: "filter", path: ["c"], nameLoc: 33, valueLoc: 33, repr: "c" },
                    ],
                  },
                }),
              ],
            },
          }),
        ],
      },
    });
    expect(filter("/t{(a==1 or b==2) and c}")).toMatchObject({
      repr: "(a==1 or b==2) and c",
      logic: {
        op: "and",
        operands: [{ repr: "(a==1 or b==2)", logic: { op: "or" } }, { path: ["c"] }],
      },
    });
    expect(filter('/t{s == "ok" or s==MOVING or n>=$min}')).toMatchObject({
      logic: {
        operands: [
          {
            logic: {
              operands: [
                { value: "ok", repr: 's == "ok"' },
                { value: "MOVING", isEnum: true },
              ],
            },
          },
          { operator: ">=", value: { variableName: "min" }, valueLoc: 32 },
        ],
      },
    });
    expect(filter("/t.a{x==null}")).toEqual({
      type: "filter",
      path: ["x"],
      operator: "==",
      value: null,
      nameLoc: 5,
      valueLoc: 8,
      repr: "x==null",
    });
    expect(filter("/t.a{x.y != null}")).toMatchObject({
      path: ["x", "y"],
      operator: "!=",
      value: null,
    });
    // A single plain comparison and a bare field parse as before
    expect(filter("/t{a==1}")).not.toHaveProperty("logic");
    expect(filter("/t{a}")).toEqual({
      type: "filter",
      path: ["a"],
      value: undefined,
      nameLoc: 3,
      valueLoc: 3,
      repr: "a",
    });
    for (const invalid of [
      "/t{a==1 or}",
      "/t{not}",
      "/t{a==1 and or b}",
      "/t{(a==1}",
      "/t{a==1 orb==2}",
      "/t{nota}",
    ]) {
      const part = parseMessagePath(invalid)?.messagePath.at(-1);
      expect(part != undefined && "logic" in part).toBe(false);
    }
  });

  it("returns undefined for invalid strings", () => {
    expect(parseMessagePath("[100")).toBeUndefined();
    expect(parseMessagePath("/topic[100]")).toBeUndefined();
    expect(parseMessagePath("/topic.foo[0][]")).toBeUndefined();
    expect(parseMessagePath("/topic.foo[].bar")).toBeUndefined();
    expect(parseMessagePath("/topic.foo[bar]")).toBeUndefined();
    expect(parseMessagePath("/topic.foo{bar==}")).toBeUndefined();
    expect(parseMessagePath("/topic.foo.@mul(")).toBeUndefined();
    expect(parseMessagePath("/topic.foo{bar==1abc}")).toBeUndefined();
  });

  it("uses the cached value instead of parse the path again", () => {
    const path = "/some/topic";
    const invalidPath = "/some/topic[";

    const parse = vi.mocked(parser.parsePath).mockClear();
    const firstResult = parseWithRanges(path);

    expect(firstResult).toBeDefined();
    expect(parseWithRanges(path)).toBe(firstResult);
    expect(parse).toHaveBeenCalledTimes(1);

    // Invalid paths are cached too
    expect(parseWithRanges(invalidPath)).toBeUndefined();
    expect(parseWithRanges(invalidPath)).toBeUndefined();
    expect(parse).toHaveBeenCalledTimes(2);
  });
});

describe("source ranges", () => {
  it("records where each part was read", () => {
    const path = '/a/b."x y"[1:2]{n=="}"}.`z`{p==1 and q}.@mul(2, 3).@derivative.@abs';
    const parsed = parseWithRanges(path)!;
    const text = (range?: { start: number; end: number }) =>
      range && path.slice(range.start, range.end);

    expect(text(parsed.topicLoc)).toBe("/a/b");
    expect(parsed.messagePath.map(({ loc }) => text(loc))).toEqual([
      '"x y"',
      "[1:2]",
      '{n=="}"}',
      "`z`",
      "{p==1 and q}",
      ".@mul(2, 3)",
    ]);
    expect(text(parsed.modifierLoc)).toBe(".@derivative");
    expect(parsed.modifiersAfter!.map(({ loc }) => text(loc))).toEqual([".@abs"]);
  });

  it("counts from the start of the text inside an expression", () => {
    const path = '  (/a.x - "/b c".y[0]).@abs ';
    const [part] = parseWithRanges(path)!.messagePath;
    const operands = part?.type === "expression" ? [...expressionPaths(part.expression)] : [];

    expect(path.slice(part!.loc!.start, part!.loc!.end)).toBe('(/a.x - "/b c".y[0])');
    expect(operands.map(pathRange).map((r) => path.slice(r!.start, r!.end))).toEqual([
      "/a.x",
      '"/b c".y[0]',
    ]);
  });
});

it.each(["1e3", "1e-3", "12"])("quotes the topic name %s, which reads as a number", (name) => {
  expect(parseMessagePath(`${quoteTopicNameIfNeeded(name)}.x`)?.topicName).toBe(name);
  expect(quoteTopicNameIfNeeded(name)).toBe(`\`${name}\``);
});

it("asks for a topic in a time-series function", () => {
  expect(messagePathSyntaxError("(2).derivative() * 3")?.message).toBe(
    "A time-series function needs a topic, whose values change over time",
  );
});
