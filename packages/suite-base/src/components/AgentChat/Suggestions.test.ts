// SPDX-License-Identifier: MPL-2.0

import { applySuggestion, filterSuggestions, Suggestion, suggestQuery } from "./Suggestions";

const item = (label: string, insert = label): Suggestion => ({
  key: label,
  kind: "topic",
  label,
  insert,
});

describe("suggestQuery", () => {
  it("asks for saved questions after a leading slash", () => {
    expect(suggestQuery("/spe", 4)).toEqual({ trigger: "/", query: "spe", start: 0 });
  });

  it("asks for nothing once the slash text has a space or text after the caret", () => {
    expect(suggestQuery("/odom speed", 11)).toBeUndefined();
    expect(suggestQuery("/od", 1)).toBeUndefined();
  });

  it("asks for panels and topics after an @ that starts a word", () => {
    expect(suggestQuery("plot @od", 8)).toEqual({ trigger: "@", query: "od", start: 5 });
    expect(suggestQuery("@", 1)).toEqual({ trigger: "@", query: "", start: 0 });
    expect(suggestQuery("mail me@home", 12)).toBeUndefined();
  });
});

describe("filterSuggestions", () => {
  it("keeps rows containing the query, ones starting with it first", () => {
    const rows = [item("/camera/odom"), item("/odom"), item("/imu")];
    expect(filterSuggestions(rows, "ODOM").map((row) => row.label)).toEqual([
      "/odom",
      "/camera/odom",
    ]);
  });

  it("matches the detail too, and shows at most eight rows", () => {
    expect(filterSuggestions([{ ...item("Speed"), detail: "Plot!a1" }], "plot")).toHaveLength(1);
    const many = Array.from({ length: 20 }, (_, i) => item(`/topic${i}`));
    expect(filterSuggestions(many, "")).toHaveLength(8);
  });
});

describe("applySuggestion", () => {
  it("replaces the whole box with a saved question", () => {
    const query = suggestQuery("/sp", 3)!;
    expect(applySuggestion("/sp", 3, query, item("Plot the speed"))).toEqual({
      draft: "Plot the speed",
      caret: 14,
    });
  });

  it("puts a mention in place of the @ word, keeping the text around it", () => {
    const draft = "plot @od against time";
    const query = suggestQuery(draft, 8)!;
    expect(applySuggestion(draft, 8, query, item("/odom"))).toEqual({
      draft: "plot /odom  against time",
      caret: 11,
    });
  });
});
