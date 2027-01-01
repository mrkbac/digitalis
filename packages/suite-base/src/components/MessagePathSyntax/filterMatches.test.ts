// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";

import {
  filterMatches,
  MessagePathFilter,
  OperatorType,
  parseMessagePath,
} from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";

describe("filterMatches", () => {
  function setup(overrides: Partial<MessagePathFilter> = {}): Immutable<MessagePathFilter> {
    return {
      path: ["a"],
      value: BasicBuilder.number(),
      operator: "==",
      type: "filter",
      nameLoc: BasicBuilder.number(),
      valueLoc: BasicBuilder.number(),
      repr: "",
      ...overrides,
    };
  }

  describe("value matching", () => {
    it("returns false for undefined value", () => {
      const filter = setup();
      expect(filterMatches(filter, undefined)).toBe(false);
    });

    it("returns false for empty path and undefined value", () => {
      const filter = setup({ path: [] });
      expect(filterMatches(filter, undefined)).toBe(false);
    });

    it("returns error when filter value is an object", () => {
      const filter = setup({
        value: { variableName: BasicBuilder.string(), startLoc: BasicBuilder.number() },
      });
      expect(() => filterMatches(filter, { a: BasicBuilder.number() })).toThrow(
        new Error("filterMatches only works on paths where global variables have been filled in"),
      );
    });

    it("returns false for undefined filter value", () => {
      const filter = setup({ value: undefined });
      expect(filterMatches(filter, { a: BasicBuilder.number() })).toBe(false);
    });

    it("returns false for non-matching value", () => {
      const value = BasicBuilder.number();
      const secondValue = value + 1;
      const filter = setup({ value });
      expect(filterMatches(filter, { a: secondValue })).toBe(false);
    });

    it("returns true for matching value", () => {
      const value = BasicBuilder.number();
      const filter = setup({ value });
      expect(filterMatches(filter, { a: value })).toBe(true);
    });
  });

  describe("nested value matching", () => {
    it("returns false for non-matching or missing nested value", () => {
      const value = BasicBuilder.number();
      const filter = setup({ path: ["a", "b"], value });
      expect(filterMatches(filter, { a: { b: value + 1 } })).toBe(false);
      expect(filterMatches(filter, { a: {} })).toBe(false);
      expect(filterMatches(filter, { a: { b: {} } })).toBe(false);
    });

    it("returns true for matching nested value", () => {
      const value = BasicBuilder.number();
      const filter = setup({ path: ["a", "b"], value });
      expect(filterMatches(filter, { a: { b: value } })).toBe(true);
    });
  });

  describe("operator matching", () => {
    it.each([
      ["==", 1, 1, true],
      ["==", 1, 2, false],
      ["!=", 1, 1, false],
      ["!=", 1, 2, true],
      [">", 2, 1, true],
      [">=", 2, 1, true],
      [">=", 1, 1, true],
      [">=", 1, 2, false],
      ["<", 1, 2, true],
      ["<", 2, 1, false],
      ["<=", 1, 2, true],
      ["<=", 1, 1, true],
      ["<=", 2, 1, false],
    ])("returns %s for %s %s %s", (operator, testValue, filterValue, expectedResult) => {
      const filter = setup({ value: filterValue, operator: operator as OperatorType });
      expect(filterMatches(filter, { a: testValue })).toBe(expectedResult);
    });

    it("returns false for invalid operator", () => {
      const filter = setup({ value: BasicBuilder.number(), operator: "invalid" as any });
      expect(filterMatches(filter, { a: BasicBuilder.number() })).toBe(false);
    });
  });

  describe("not, and, or and null", () => {
    function matches(filterText: string, value: unknown): boolean {
      const part = parseMessagePath(`/t{${filterText}}`)?.messagePath[0];
      if (part?.type !== "filter") {
        throw new Error(`not a filter: ${filterText}`);
      }
      return filterMatches(part, value);
    }

    it.each([
      ['status=="ok" or status=="warn"', { status: "warn" }, true],
      ['status=="ok" or status=="warn"', { status: "error" }, false],
      ["a==1 and b==2", { a: 1, b: 2 }, true],
      ["a==1 and b==2", { a: 1, b: 3 }, false],
      ["not enabled", { enabled: false }, true],
      ["not enabled", { enabled: true }, false],
      // Nothing is known about what is missing
      ["not enabled", {}, false],
      ["not enabled==true", {}, false],
      ["enabled", { enabled: true }, true],
      ["enabled", { enabled: false }, false],
      ["enabled", {}, false],
      ["not a==1", { a: 2 }, true],
      // `and` binds tighter than `or`, parentheses group
      ["a==1 or a==2 and b==1", { a: 1, b: 0 }, true],
      ["(a==1 or a==2) and b==1", { a: 1, b: 0 }, false],
      ["x==null", {}, true],
      ["x==null", { x: null }, true],
      ["x==null", { x: 0 }, false],
      ["x.y==null", { x: 5 }, true],
      ["x != null", { x: 0 }, true],
      ["x != null", {}, false],
      ["x>null", { x: 1 }, false],
      ["x == 1", { x: 1 }, true],
    ])("{%s} on %j is %s", (filterText, value, expected) => {
      expect(matches(filterText, value)).toBe(expected);
    });
  });
});
