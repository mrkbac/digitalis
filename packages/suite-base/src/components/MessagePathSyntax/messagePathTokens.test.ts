// SPDX-License-Identifier: MPL-2.0

import { computedFieldTokens, messagePathTokens, topicOfToken } from "./messagePathTokens";

const tokensOf = (path: string, kind: string) =>
  messagePathTokens(path)
    .filter((token) => token.kind === kind)
    .map((token) => token.text);

describe("messagePathTokens", () => {
  it("splits a path with slices and filters", () => {
    const path = '/robot/io.status[:]{name=="a/b.c"}.values[$i]{key==AUTO}.value.@abs';
    expect(messagePathTokens(path).map(({ kind, text }) => [kind, text])).toEqual([
      ["topic", "/robot/io"],
      ["field", ".status"],
      ["punctuation", "["],
      ["punctuation", ":"],
      ["punctuation", "]"],
      ["punctuation", "{"],
      ["field", "name"],
      ["punctuation", "=="],
      ["literal", '"a/b.c"'],
      ["punctuation", "}"],
      ["field", ".values"],
      ["punctuation", "["],
      ["variable", "$i"],
      ["punctuation", "]"],
      ["punctuation", "{"],
      ["field", "key"],
      ["punctuation", "=="],
      ["literal", "AUTO"],
      ["punctuation", "}"],
      ["field", ".value"],
      ["modifier", ".@abs"],
    ]);
  });

  it.each([
    ["/a/b.x - /c.y * 2", ["/a/b", "/c"]],
    ["(/a.x - /a.y).@abs / -/b.z", ["/a", "/a", "/b"]],
    ["/a.x.@mul(2, /b.y)", ["/a", "/b"]],
    ["/a.x.@product(width, height)", ["/a"]],
    ['"/my \\"topic".x', ['"/my \\"topic"']],
    ["`my topic`.x + `b``c`.y", ["`my topic`", "`b``c`"]],
    ['/a.s == "/b"', ["/a"]],
    ["not /a.x == 1 and /b.ok", ["/a", "/b"]],
    ["odom.x", ["odom"]],
    ["nothing.x", ["nothing"]],
    ["/", ["/"]],
    ["1.5", []],
    ["1e-6", []],
  ])("finds the topics of %s", (path, topics) => {
    expect(tokensOf(path, "topic")).toEqual(topics);
  });

  it.each([
    ["/a{x==1 and not (y or z!=null)}.b", ["and", "not", "or", "null"]],
    ["not /a.x or /a.y", ["not", "or"]],
  ])("finds the keywords of %s", (path, keywords) => {
    expect(tokensOf(path, "keyword")).toEqual(keywords);
  });

  it.each([
    ["1.5", ["1.5"]],
    ["/a{x==-5}.b[0:2]", ["-5", "0", "2"]],
    ["/a.x * 1e-3 + .5", ["1e-3", ".5"]],
    ["/a.x == 'go'", ["'go'"]],
  ])("finds the literals of %s", (path, literals) => {
    expect(tokensOf(path, "literal")).toEqual(literals);
  });

  it.each([
    ["/a{x.@abs<1}.b", [".@abs"]],
    ["/a.p[:]{@norm<2 and not (x.@abs>1)}.z.@min", ["@norm", ".@abs", ".@min"]],
  ])("finds the functions of %s", (path, functions) => {
    expect(tokensOf(path, "modifier")).toEqual(functions);
  });

  it("keeps every character of any prefix of a path", () => {
    const path =
      'not ("/a \\" b".c[$i:2]{x=="q" or `y`!=null}.@mul(2, /b.y) - `t`.z) ** 0x1F >= .5 é ]})';
    for (let end = 0; end <= path.length; end++) {
      const prefix = path.slice(0, end);
      const tokens = messagePathTokens(prefix);
      expect(tokens.map((token) => token.text).join("")).toBe(prefix);
      for (const { start, text } of tokens) {
        expect(prefix.startsWith(text, start)).toBe(true);
      }
    }
  });

  it("finds the topic, fields and functions of an expression in a filter", () => {
    const path = "/a.points[:]{t - (/a.points[:].t).@min<5 and x>y}.z";
    expect(tokensOf(path, "topic")).toEqual(["/a", "/a"]);
    expect(tokensOf(path, "modifier")).toEqual([".@min"]);
  });
});

describe("computedFieldTokens", () => {
  it("splits each field like a filter, and keeps every character", () => {
    const text = "far = @norm;  a = t - (/a.points[:].t).@min; ";
    const tokens = computedFieldTokens(text);
    expect(tokens.map((token) => token.text).join("")).toBe(text);
    for (const token of tokens) {
      expect(text.startsWith(token.text, token.start)).toBe(true);
    }
    const kinds = tokens.map(({ kind, text: part }) => [kind, part]);
    expect(kinds[0]).toEqual(["text", "far = "]);
    expect(kinds).toContainEqual(["modifier", "@norm"]);
    expect(kinds).toContainEqual(["field", "t"]);
    expect(kinds).toContainEqual(["topic", "/a"]);
  });
});

describe("topicOfToken", () => {
  it.each([
    ["/a/b", "/a/b"],
    ['"/a \\"b"', '/a "b'],
    ["`a``b`", "a`b"],
  ])("reads %s as %s", (text, topic) => {
    expect(topicOfToken(text)).toBe(topic);
  });
});
