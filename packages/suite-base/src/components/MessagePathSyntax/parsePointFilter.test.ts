// SPDX-License-Identifier: MPL-2.0

import { parsePointFilter } from "./parsePointFilter";
import { pointFilterCompletions } from "./pointFilterCompletions";

const FIELDS = ["x", "y", "z", "intensity"];

/** `text` with the wrong part in «» */
function marked(text: string): string | undefined {
  const { problem } = parsePointFilter(text, FIELDS);
  if (!problem) {
    return undefined;
  }
  const { start, end } = problem.loc ?? { start: 0, end: text.length };
  return `${text.slice(0, start)}«${text.slice(start, end)}»${text.slice(end)}`;
}

describe("parsePointFilter", () => {
  it.each([
    "",
    "{intensity>10}{z<2}",
    "{x.@abs<1.2 and y.@abs<0.6}",
    "{not (@norm<2 or z>$ceiling)}",
    "{@max(x, intensity, 2, $least)>1}",
  ])("accepts %s", (text) => {
    expect(marked(text)).toBeUndefined();
  });

  it.each([
    ["{intensty>10}", "{«intensty»>10}"],
    ["{z<2}{nope>1}", "{z<2}{«nope»>1}"],
    ["{z<}", "{z<«}»"],
    ["{z}", "«{z}»"],
    ["{z.@nope<1}", "{z«.@nope»<1}"],
    ["{z<HIGH}", "{z<«HIGH»}"],
    ["{z<2}.x", "{z<2}.«x»"],
    ["z<2", "z«<»2"],
  ])("marks what is wrong in %s", (text, expected) => {
    expect(marked(text)).toBe(expected);
  });

  it.each([
    ["{z<}", 'Unexpected "}"'],
    ["{z<2}{nope>1}", "No such field: nope"],
    ["{z}", "The filter {z} is not finished"],
    ["{@max(x, nope)>1}", "No such field: nope"],
    ["{z<HIGH}", "Compare with a number or a $variable, not HIGH"],
  ])("explains what is wrong in %s", (text, message) => {
    expect(parsePointFilter(text, FIELDS).problem?.message).toBe(message);
  });

  it("accepts a distance until the fields are known", () => {
    expect(parsePointFilter("{@norm>1}").problem).toBeUndefined();
    expect(parsePointFilter("{@norm>1}", ["intensity"]).problem).toBeDefined();
  });

  it("suggests only fields that a filter can name", () => {
    const fields = ["x", "return.id", "return id", "ring_2"];
    expect(pointFilterCompletions("", 0, fields, []).items).toEqual(["{x>0}", "{ring_2>0}"]);
    expect(pointFilterCompletions("{}", 1, fields, []).items).toEqual(["x", "ring_2"]);
  });

  it("suggests the field that was probably meant", () => {
    expect(parsePointFilter("{intensty>10}", FIELDS).problem?.fix).toBe("intensity");
  });
});

describe("pointFilterCompletions", () => {
  /** Completions where `|` is in the text, and the text they replace */
  const complete = (text: string) => {
    const cursor = text.indexOf("|");
    const value = text.replace("|", "");
    const { items, start, end } = pointFilterCompletions(value, cursor, FIELDS, ["top"]);
    return { items, replaces: value.slice(start, end) };
  };

  it("offers whole examples for an empty filter", () => {
    expect(complete("|").items).toEqual(["{x>0}", "{y>0}", "{z>0}", "{intensity>0}", "{@norm>1}"]);
  });

  it.each([
    ["{int|}", "int"],
    ["{|}", ""],
    ["{z<2 and i|}", "i"],
    ["{not (i|)}", "i"],
    ["{z<2}{i|}", "i"],
  ])("offers fields at %s", (text, replaces) => {
    expect(complete(text)).toEqual({ items: [...FIELDS, "@norm"], replaces });
  });

  it("offers variables as a value", () => {
    expect(complete("{z<|}")).toEqual({ items: ["$top"], replaces: "" });
    expect(complete("{z<$t|}")).toEqual({ items: ["$top"], replaces: "$t" });
  });

  it("offers functions", () => {
    expect(complete("{z.@a|<1}")).toEqual({
      items: expect.arrayContaining(["abs", "round(2)"]),
      replaces: "a",
    });
    expect(complete("{z.@|}").items).not.toContain("max_age(1)");
    expect(complete("{@|}").items).toEqual(["norm"]);
  });

  it.each(["{z|}", "{z<2}|", "{z<2 |}"])("offers nothing at %s", (text) => {
    expect(complete(text).items).toEqual([]);
  });
});
