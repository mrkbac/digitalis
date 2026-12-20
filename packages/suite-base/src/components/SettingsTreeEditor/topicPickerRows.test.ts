// SPDX-License-Identifier: MPL-2.0

import { buildTopicPickerRows, filterTopicPickerRows } from "./topicPickerRows";

const topic = (name: string) => ({ label: name, value: name });
const none = { label: "None", value: undefined };

const options = [
  none,
  topic("/camera/front/image_raw"),
  topic("/camera/front/throttled/compressed"),
  topic("/camera/rear/image_raw"),
  topic("/lidar/points"),
];

/** Rows as indented text, to compare whole layouts at a glance. */
function outline(rows: ReturnType<typeof buildTopicPickerRows>): string[] {
  return rows.map(
    (row) => "  ".repeat(row.depth) + (row.type === "namespace" ? `${row.text}/` : row.text),
  );
}

describe("buildTopicPickerRows", () => {
  it("lists options without a topic first, then topics under shared namespaces", () => {
    expect(outline(buildTopicPickerRows(options))).toEqual([
      "None",
      "/camera/",
      "  front/",
      "    image_raw",
      "    throttled/compressed",
      "  rear/image_raw",
      "/lidar/points",
    ]);
  });

  it("records the namespaces each row sits in", () => {
    const rows = buildTopicPickerRows(options);
    const compressed = rows.find((row) => row.text === "throttled/compressed");
    expect(compressed?.namespaces).toEqual(["/camera", "/camera/front"]);
    expect(compressed?.type === "option" && compressed.option.value).toBe(
      "/camera/front/throttled/compressed",
    );
  });

  it("merges a chain of namespaces with a single child into one row", () => {
    const rows = buildTopicPickerRows([
      topic("/robot/sensors/camera/left/image"),
      topic("/robot/sensors/camera/right/image"),
    ]);
    expect(outline(rows)).toEqual(["/robot/sensors/camera/", "  left/image", "  right/image"]);
  });
});

describe("filterTopicPickerRows", () => {
  const rows = buildTopicPickerRows(options);

  it("hides the rows of a collapsed namespace without a query", () => {
    expect(outline(filterTopicPickerRows(rows, "", new Set(["/camera/front"])))).toEqual([
      "None",
      "/camera/",
      "  front/",
      "  rear/image_raw",
      "/lidar/points",
    ]);
  });

  it("shows topics matching every word of the query with their namespaces, collapsed or not", () => {
    expect(
      outline(filterTopicPickerRows(rows, " RAW  rear ", new Set(["/camera", "/camera/front"]))),
    ).toEqual(["/camera/", "  rear/image_raw"]);
  });

  it("matches words anywhere in the full topic name", () => {
    expect(outline(filterTopicPickerRows(rows, "front compressed", new Set()))).toEqual([
      "/camera/",
      "  front/",
      "    throttled/compressed",
    ]);
  });
});
