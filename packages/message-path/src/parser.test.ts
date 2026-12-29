// SPDX-License-Identifier: MPL-2.0

import { parsePathExpression, parsePlainPath } from "./parser";

const literalValue = (text: string) => {
  const { result } = parsePathExpression(text);
  return result?.kind === "literal" ? result.value : undefined;
};

describe("parsePathExpression", () => {
  it.each([
    ["0", 0n],
    ["9007199254740993", 9007199254740993n],
    ["1_000", 1000n],
    ["0xfF_00", 0xff00n],
    ["0B101", 5n],
    ["0o17", 15n],
    [".5", 0.5],
    ["0.25", 0.25],
    ["1_0.2_5e+1_0", 10.25e10],
    ["2E-3", 0.002],
  ])("reads the number %s", (text, value) => {
    expect(literalValue(text)).toBe(value);
  });

  it.each(["01", "1_", "1__0", "0x", "0x1_", "0b2", "1.", "1e", "1e+", "1.5.2"])(
    "rejects the number %s",
    (text) => {
      expect(parsePathExpression(text).result).toBeUndefined();
    },
  );

  it("reads escapes in strings", () => {
    expect(literalValue(String.raw`"a\tb\\ \/ \u00e9 \"'"`)).toBe("a\tb\\ / \u00e9 \"'");
    expect(literalValue(String.raw`'\'"'`)).toBe(`'"`);
    expect(parsePathExpression('"a\nb"').result).toBeUndefined();
  });

  it("reads a quoted topic only if a field follows", () => {
    expect(parsePathExpression('"/a b"').result).toEqual({ kind: "literal", value: "/a b" });
    expect(parsePathExpression('"/a b".x').result).toMatchObject({
      kind: "path",
      topicName: "/a b",
    });
  });

  it("reads names that start with a keyword", () => {
    expect(parsePathExpression("not_set - nullable/or").result).toMatchObject({
      left: { topicName: "not_set" },
      right: { topicName: "nullable/or" },
    });
    expect(parsePathExpression("or/x - 1").result).toBeUndefined();
  });

  it("does not throw on input nested too deeply for the call stack", () => {
    expect(parsePathExpression("(".repeat(1e5)).result).toBeUndefined();
  });
});

describe("parse errors", () => {
  it.each([
    // the offset of the first character that fits no reading of the text
    [parsePlainPath, "/a.b c", { offset: 4, unclosed: undefined }],
    [parsePlainPath, "/a{b==1x}", { offset: 7, unclosed: undefined }],
    [parsePlainPath, "/a{(b)}", { offset: 6, unclosed: undefined }],
    [parsePlainPath, "/a{==null}", { offset: 9, unclosed: undefined }],
    [parsePathExpression, "/a.x - 0x_1", { offset: 9, unclosed: undefined }],
    // the innermost bracket or quote still open at the end
    [parsePlainPath, '/a{b=="c', { offset: 8, unclosed: 6 }],
    [parsePlainPath, "/a{(b==1) and ", { offset: 14, unclosed: 2 }],
    [parsePathExpression, "2 * (/a.x - ", { offset: 12, unclosed: 4 }],
    [parsePathExpression, "/a.x - ", { offset: 7, unclosed: undefined }],
  ])("locates the error (case %#)", (parse, text, expected) => {
    expect(parse(text)).toEqual({ result: undefined, ...expected });
  });
});
