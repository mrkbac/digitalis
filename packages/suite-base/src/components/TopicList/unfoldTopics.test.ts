// SPDX-License-Identifier: MPL-2.0

import { MessageDefinition } from "@foxglove/message-definition";

import { TopicListRow } from "./groupTopicListItems";
import { fieldValues, unfoldTopics } from "./unfoldTopics";

const datatypes = new Map<string, MessageDefinition>([
  [
    "Scan",
    {
      definitions: [
        { name: "UNKNOWN", type: "uint8", isConstant: true, value: 0 },
        { name: "header", type: "Header", isComplex: true },
        { name: "hits", type: "Hit", isComplex: true, isArray: true },
      ],
    },
  ],
  ["Header", { definitions: [{ name: "frame_id", type: "string" }] }],
  ["Hit", { definitions: [{ name: "range m", type: "float32" }] }],
]);

function topicRow(name: string, schemaName: string): TopicListRow {
  return {
    type: "topic",
    item: { item: { name, schemaName }, score: 0, positions: new Set(), start: 0, end: 0 },
  };
}

const describeRow = (row: TopicListRow) =>
  row.type === "namespace"
    ? row.key
    : [
        row.type === "topic" ? row.item.item.name : row.item.item.fullPath,
        row.depth ?? 0,
        row.unfolding ?? "-",
      ].join(" ");

describe("unfoldTopics", () => {
  it("only marks what can be unfolded while all are folded", () => {
    // Given
    const rows = [topicRow("/scan", "Scan"), topicRow("/raw", "Unknown")];

    // When / Then
    expect(unfoldTopics(rows, datatypes, () => false).map(describeRow)).toEqual([
      "/scan 0 folded",
      "/raw 0 -",
    ]);
  });

  it("lists the fields of what is unfolded, with paths that panels can read", () => {
    // Given
    const unfolded = new Set(["/scan", "/scan.hits"]);

    // When
    const rows = unfoldTopics([topicRow("/scan", "Scan")], datatypes, (path) => unfolded.has(path));

    // Then
    expect(rows.map(describeRow)).toEqual([
      "/scan 0 unfolded",
      "/scan.header 1 folded",
      "/scan.hits 1 unfolded",
      '/scan.hits[:]."range m" 2 -',
    ]);
  });

  it("shows no field twice when a search found some", () => {
    // Given: a search that found one field of each of two topics
    const found = [topicRow("/a", "Scan"), topicRow("/b", "Scan")].flatMap((row) => [
      row,
      ...unfoldTopics([row], datatypes, () => true).slice(2, 3),
    ]);

    // When / Then
    expect(unfoldTopics(found, datatypes, (path) => path === "/a").map(describeRow)).toEqual([
      "/a 0 unfolded",
      "/a.header 1 folded",
      "/a.hits 1 folded",
      "/b 0 folded",
      "/b.header.frame_id 2 -",
    ]);
  });
});

describe("fieldValues", () => {
  it("reads a field, also of each item of a list", () => {
    // Given
    const message = { header: { frame_id: "map" }, hits: [{ range: 1 }, { range: 2 }] };

    // When / Then
    expect(fieldValues(message, ["header", "frame_id"], 5)).toEqual(["map"]);
    expect(fieldValues(message, ["hits", "range"], 5)).toEqual([1, 2]);
    expect(fieldValues(message, ["hits", "range"], 1)).toEqual([1]);
    expect(fieldValues(undefined, ["header", "frame_id"], 5)).toEqual([undefined]);
  });
});
