// SPDX-License-Identifier: MPL-2.0

import { parsePointFilter } from "./parsePointFilter";
import { computedFieldCompletions, pointFilterCompletions } from "./pointFilterCompletions";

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
    "{@norm(x, y)>2}",
    '{@in("map").z<3}{@in("base_link").@norm>2}',
    "{not @in($frame).@norm(x, y)<2}",
    '{@in("map").z.@abs<3}',
    "{x>y}",
    "{z - 1<$ceiling * 2}{(x).@max - x<=1}",
    '{@in("map").z - z>1}',
    "{(points[0:9]{z>1}.x).@mean<x}",
    "{points[0:9]{z>1}.x.@mean<x}",
    "{z.@min<2 and z.@abs.@max>x}",
    '{@in("map").z - @in("map").z.@min<1}',
    "{@norm - @norm.@min<1}",
  ])("accepts %s", (text) => {
    expect(marked(text)).toBeUndefined();
  });

  it.each([
    ["{intensty>10}", "{«intensty»>10}"],
    ["{z<2}{nope>1}", "{z<2}{«nope»>1}"],
    ["{z<}", "{z<«}»"],
    ["{z - 1}", "«{z - 1}»"],
    ["{z.@nope<1}", "{z«.@nope»<1}"],
    ["{z<HIGH}", "{z<«HIGH»}"],
    ["{z<2}.x", "{z<2}.«x»"],
    ["z<2", "z«<»2"],
    ["{@in(map).z<3}", "{«@in(map)».z<3}"],
    ['{@in("map")<3}', '{«@in("map")»<3}'],
    ['{@in("map").intensity<3}', '{@in("map").«intensity»<3}'],
    ['{z.@in("map").z<3}', '{z«.@in("map")».z<3}'],
    ["{z - 1<nope * 2}", "{z - 1<«nope» * 2}"],
    ["{z-1<2}", "{z«-1»<2}"],
    ["{z - 1}", "«{z - 1}»"],
    ["{z.@length<2}", "{z«.@length»<2}"],
    ["{(z - 1).@nope<2}", "{(z - 1)«.@nope»<2}"],
    ["{x - @in(map).z<3}", "{x - «@in(map)».z<3}"],
    ["{x - /other.points[:].x<3}", "{x - «/other.points[:].x»<3}"],
  ])("marks what is wrong in %s", (text, expected) => {
    expect(marked(text)).toBe(expected);
  });

  it.each([
    ["{z<}", 'Unexpected "}"'],
    ["{z<2}{nope>1}", "No such field: nope"],
    ["{z - 1}", "The filter {z - 1} is not finished"],
    ["{@max(x, nope)>1}", "No such field: nope"],
    ['{@norm("x", "y")>1}', 'No such field: "x"'],
    ["{points[:]{z<HIGH}.x.@min<x}", "Compare with a number, a $variable or a field, not HIGH"],
    ["{z<HIGH}", "Compare with a number, a $variable or a field, not HIGH"],
    ["{@in(map).z<3}", '.in() needs the name of a frame in quotes, like .in("map")'],
    ['{@in("map")<3}', '.in("map") is a position: add .x, .y, .z or .norm()'],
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

describe("computedFieldCompletions", () => {
  const complete = (text: string) => {
    const cursor = text.indexOf("|");
    const value = text.replace("|", "");
    const fields = ["x", "y", "z", "timestamp"];
    const { items, start, end } = computedFieldCompletions(value, cursor, fields, ["top"]);
    return { items, replaces: value.slice(start, end) };
  };
  const FIELD_ITEMS = ["x", "y", "z", "timestamp", ".norm()"];

  it("offers whole examples at first", () => {
    expect(complete("|").items).toEqual([
      "height = z + 1",
      "distance = .norm()",
      "after = timestamp - timestamp.min()",
    ]);
  });

  it.each([
    ["ti|", "ti"],
    ["a = |", ""],
    ["a = ti|", "ti"],
    ["a = x - t|", "t"],
    ["far = @norm; |", ""],
    ["far = @norm; b = x * (t|)", "t"],
    ["a = t|; b = x", "t"],
  ])("offers fields at %s", (text, replaces) => {
    expect(complete(text)).toEqual({ items: FIELD_ITEMS, replaces });
  });

  it.each(["hei|ght = x", "a = x; |b = y", "|a = x"])("offers nothing for a name at %s", (text) => {
    expect(complete(text).items).toEqual([]);
  });

  it("offers functions", () => {
    const { items, replaces } = complete("a = x; b = timestamp.@mi|");
    expect(items).toContain("min()");
    expect(replaces).toBe("@mi");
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
    expect(complete("|").items).toEqual([
      "{x>0}",
      "{y>0}",
      "{z>0}",
      "{intensity>0}",
      "{.norm()>1}",
    ]);
  });

  it.each([
    ["{int|}", "int"],
    ["{|}", ""],
    ["{z<2 and i|}", "i"],
    ["{not (i|)}", "i"],
    ["{z<2}{i|}", "i"],
  ])("offers fields at %s", (text, replaces) => {
    expect(complete(text)).toEqual({ items: [...FIELDS, ".norm()"], replaces });
  });

  it("offers variables as a value", () => {
    expect(complete("{z<|}")).toEqual({ items: ["$top"], replaces: "" });
    expect(complete("{z<$t|}")).toEqual({ items: ["$top"], replaces: "$t" });
  });

  it("offers functions", () => {
    expect(complete("{z.@a|<1}")).toEqual({
      items: expect.arrayContaining(["abs()", "round(2)"]),
      replaces: "@a",
    });
    expect(complete("{z.a|<1}")).toEqual({
      items: expect.arrayContaining(["abs()", "round(2)"]),
      replaces: "a",
    });
    expect(complete("{z<3.|}").items).toEqual([]);
    expect(complete("{z.@|}").items).not.toContain("max_age(1)");
    expect(complete("{@|}").items).toEqual([".norm()", '.in("map")']);
  });

  it("offers frames, and what a position there has", () => {
    const frames = ["map", "base_link"];
    const inFrames = (text: string) => {
      const cursor = text.indexOf("|");
      const value = text.replace("|", "");
      const { items, start, end } = pointFilterCompletions(value, cursor, FIELDS, [], frames);
      return { items, replaces: value.slice(start, end) };
    };
    expect(inFrames("{@|}").items).toEqual([".norm()", '.in("map")', '.in("base_link")']);
    expect(inFrames('{@in("ba|")}')).toEqual({ items: frames, replaces: "ba" });
    expect(inFrames('{@in("map|_old").z<1}')).toEqual({ items: frames, replaces: "map_old" });
    expect(inFrames('{@in("ba|se(link)").z<3}').replaces).toBe("base(link)");
    expect(inFrames('{@in("|} {@in("map").z>0}').replaces).toBe("");
    expect(inFrames('{@in("map").|}').items).toEqual(["x", "y", "z"]);
    expect(inFrames('{@in("map").@|}').items).toEqual(["norm()"]);
  });

  it("offers fields after an operator, and functions of all points", () => {
    expect(complete("{z - |}").items).toEqual([...FIELDS, ".norm()"]);
    expect(complete("{z>in|}").items).toEqual(["$top", ...FIELDS]);
    expect(complete("{(z).@m|}")).toEqual({
      items: expect.arrayContaining(["min()", "min(0)", "mean()", "length()"]),
      replaces: "@m",
    });
    const { items } = complete("{z.@m|}");
    expect(items).toEqual(expect.arrayContaining(["min()", "min(0)", "mean()"]));
    expect(items).not.toContain("length()");
  });

  it.each(["{z|}", "{z<2}|", "{z<2 |}"])("offers nothing at %s", (text) => {
    expect(complete(text).items).toEqual([]);
  });
});
