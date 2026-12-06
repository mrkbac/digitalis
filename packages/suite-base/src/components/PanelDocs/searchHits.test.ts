// SPDX-License-Identifier: MPL-2.0

import type { PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";

import { searchHits, type LoadedDocs } from "./PanelDocs";

const entry: LoadedDocs = {
  info: { title: "Plot", type: "Plot" } as PanelInfo,
  docs: { intro: "Plots numeric values over time." },
  schemas: [],
  sections: [
    {
      title: "Settings",
      rows: [
        {
          term: "Position",
          text: "Where the **legend** sits: floating or `top`.",
          group: "Legend",
        },
        { term: "Title", text: "Shown above the plot." },
      ],
    },
  ],
  haystack: "",
};

describe("searchHits", () => {
  it("finds rows by every word, with the text around the first match, without markup", () => {
    expect(searchHits([entry], ["legend", "floating"])).toEqual([
      {
        entry,
        at: { section: 0, row: 0 },
        place: "Settings › Legend › Position",
        before: "Where the ",
        match: "legend",
        after: " sits: floating or top.",
      },
    ]);
  });

  it("finds the page itself by its title or intro", () => {
    const hits = searchHits([entry], ["numeric"]);
    expect(hits.map((hit) => [hit.at, hit.match])).toEqual([[undefined, "numeric"]]);
  });

  it("matches a row by its term, showing the text's start", () => {
    const [hit] = searchHits([entry], ["title"]);
    expect([hit?.place, hit?.match, hit?.after]).toEqual([
      "Settings › Title",
      "",
      "Shown above the plot.",
    ]);
  });

  it("cuts long text at whole words", () => {
    const long = { ...entry, docs: { intro: `${"word ".repeat(20)}needle${" more".repeat(20)}` } };
    const [hit] = searchHits([long], ["needle"]);
    expect(hit?.before).toMatch(/^…word /);
    expect(hit?.after).toMatch(/ more…$/);
  });

  it("lists the page when the panel matches only as a whole, e.g. by schema", () => {
    const withSchema = { ...entry, schemas: ["foo_msgs/Bar"], haystack: "plot\nfoo_msgs/bar" };
    const hits = searchHits([withSchema], ["foo_msgs/bar"]);
    expect(hits.map((hit) => [hit.at, hit.before])).toEqual([
      [undefined, "Plots numeric values over time."],
    ]);
  });

  it("returns nothing for no words", () => {
    expect(searchHits([entry], [])).toEqual([]);
  });
});
