// SPDX-License-Identifier: MPL-2.0

import { parsePath } from "./parser";

// Alone, `12` and `"a"` are topics
const parseOperand = (text: string) => parsePath(`(${text})`).result;

const literalValue = (text: string) => {
  const result = parseOperand(text);
  return result?.kind === "literal" ? result.value : undefined;
};

describe("parsePath", () => {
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
      expect(parseOperand(text)).toBeUndefined();
    },
  );

  it("reads escapes in strings", () => {
    expect(literalValue(String.raw`"a\tb\\ \/ \u00e9 \"'"`)).toBe("a\tb\\ / \u00e9 \"'");
    expect(literalValue(String.raw`'\'"'`)).toBe(`'"`);
    expect(parseOperand('"a\nb"')).toBeUndefined();
  });

  it("reads a quoted topic only if a field follows", () => {
    expect(parseOperand('"/a b"')).toEqual({ kind: "literal", value: "/a b" });
    expect(parsePath('"/a b".x').result).toMatchObject({
      kind: "path",
      topicName: "/a b",
    });
  });

  it("reads names that start with a keyword", () => {
    expect(parsePath("not_set - nullable/or").result).toMatchObject({
      left: { topicName: "not_set" },
      right: { topicName: "nullable/or" },
    });
    expect(parsePath("or/x - 1").result).toMatchObject({ left: { topicName: "or/x" } });
    expect(parsePath("or - 1").result).toBeUndefined();
  });

  it("does not throw on input nested too deeply for the call stack", () => {
    expect(parsePath("(".repeat(1e5)).result).toBeUndefined();
  });
});

describe("parse errors", () => {
  it.each([
    // the offset of the first character that fits no reading of the text
    ["/a.b c", { offset: 5, unclosed: undefined }],
    ["/a{b==1x}", { offset: 7, unclosed: undefined }],
    ["/a{(b)x}", { offset: 6, unclosed: undefined }],
    ["/a{==null}", { offset: 9, unclosed: undefined }],
    ["/a.x - 0x_1", { offset: 9, unclosed: undefined }],
    // the innermost bracket or quote still open at the end
    ['/a{b=="c', { offset: 8, unclosed: 6 }],
    ["/a{(b==1) and ", { offset: 14, unclosed: 2 }],
    ["2 * (/a.x - ", { offset: 12, unclosed: 4 }],
    ["/a.x - ", { offset: 7, unclosed: undefined }],
  ])("locates the error (case %#)", (text, expected) => {
    expect(parsePath(text)).toEqual({ result: undefined, ...expected });
  });
});
