// SPDX-License-Identifier: MPL-2.0

import { PanelConfig } from "@digitalis/suite-base/types/panels";

import { migrateMarkdownPanels } from "./migrateMarkdownPanels";

const DATA = { globalVariables: {}, userNodes: {}, playbackConfig: { speed: 1 } };

describe("migrateMarkdownPanels", () => {
  it("opens Markdown panels as Notes, also inside tabs", () => {
    const result = migrateMarkdownPanels({
      ...DATA,
      layout: {
        direction: "row",
        sizes: [50, 50],
        children: [{ panels: ["Markdown!a"] }, { panels: ["Tab!t"] }],
      },
      configById: {
        "Markdown!a": { markdown: "# A", fontSize: 12 },
        "Markdown!b": {},
        "Tab!t": { activeTabIdx: 0, tabs: [{ title: "1", layout: { panels: ["Markdown!b"] } }] },
      },
    });
    expect(result.layout).toEqual({
      direction: "row",
      sizes: [50, 50],
      children: [{ panels: ["Notes!a"] }, { panels: ["Tab!t"] }],
    });
    expect(result.configById).toEqual({
      "Notes!a": { markdown: "# A", fontSize: 12 },
      "Notes!b": { markdown: "" },
      "Tab!t": { activeTabIdx: 0, tabs: [{ title: "1", layout: { panels: ["Notes!b"] } }] },
    });
  });

  it("opens a panel with a broken config as an empty note", () => {
    const configById = { "Markdown!a": null } as unknown as Record<string, PanelConfig>;
    const layout = { panels: ["Markdown!a"] };
    expect(migrateMarkdownPanels({ ...DATA, layout, configById }).configById).toEqual({
      "Notes!a": { markdown: "" },
    });
  });

  it("opens a panel without a config as an empty note", () => {
    const layout = { panels: ["Markdown!a"] };
    expect(migrateMarkdownPanels({ ...DATA, layout, configById: {} })).toEqual({
      ...DATA,
      layout: { panels: ["Notes!a"] },
      configById: { "Notes!a": { markdown: "" } },
    });
  });

  it("keeps a note that has the id the Markdown panel would get", () => {
    const layout = { panels: ["Markdown!a", "Notes!a"] };
    const configById = { "Markdown!a": { markdown: "A" }, "Notes!a": { markdown: "B" } };
    expect(migrateMarkdownPanels({ ...DATA, layout, configById })).toEqual({
      ...DATA,
      layout: { panels: ["Notes!a_", "Notes!a"] },
      configById: { "Notes!a_": { markdown: "A" }, "Notes!a": { markdown: "B" } },
    });
  });

  it("leaves a panel that shows Markdown from messages, which Notes can't", () => {
    const data = {
      ...DATA,
      layout: { panels: ["Markdown!a"] },
      configById: { "Markdown!a": { renderMode: "message", messagePath: "/a.b" } },
    };
    expect(migrateMarkdownPanels(data)).toBe(data);
  });
});
