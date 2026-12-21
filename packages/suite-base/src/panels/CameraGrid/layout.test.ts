// SPDX-License-Identifier: MPL-2.0

import { autoColumns, fittedTracks, imageKind, imageTopicNames } from "./layout";

describe("imageTopicNames", () => {
  it("keeps only image topics, sorted by name", () => {
    const topics = [
      { name: "/cam/right/image", schemaName: "sensor_msgs/msg/Image" },
      { name: "/tf", schemaName: "tf2_msgs/msg/TFMessage" },
      { name: "/cam/left/compressed", schemaName: "sensor_msgs/CompressedImage" },
      { name: "/cam/Back", schemaName: "foxglove.CompressedImage" },
      { name: "/cam/front", schemaName: "foxglove.RawImage" },
      { name: "/video", schemaName: "foxglove.CompressedVideo" },
    ];
    expect(imageTopicNames(topics)).toEqual([
      "/cam/Back",
      "/cam/front",
      "/cam/left/compressed",
      "/cam/right/image",
      "/video",
    ]);
    expect(imageTopicNames(topics, { includeRaw: false })).toEqual([
      "/cam/Back",
      "/cam/left/compressed",
      "/video",
    ]);
    expect(imageTopicNames(undefined)).toEqual([]);
  });

  it("classifies schemas", () => {
    expect(imageKind("sensor_msgs/Image")).toBe("raw-ros");
    expect(imageKind("foxglove_msgs/msg/RawImage")).toBe("raw-foxglove");
    expect(imageKind("sensor_msgs/msg/CompressedImage")).toBe("compressed-ros");
    expect(imageKind("foxglove.CompressedImage")).toBe("compressed-foxglove");
    expect(imageKind("foxglove_msgs/msg/CompressedVideo")).toBe("video");
    expect(imageKind("std_msgs/String")).toBeUndefined();
  });
});

describe("autoColumns", () => {
  it("uses one column for zero or one tile and for an unmeasured panel", () => {
    expect(autoColumns(0, 800, 600, 4 / 3)).toBe(1);
    expect(autoColumns(1, 800, 600, 4 / 3)).toBe(1);
    expect(autoColumns(4, 0, 0, 4 / 3)).toBe(1);
  });

  it("makes a square grid for square-ish panels", () => {
    expect(autoColumns(4, 800, 600, 4 / 3)).toBe(2);
    expect(autoColumns(9, 800, 600, 4 / 3)).toBe(3);
  });

  it("follows the panel shape", () => {
    expect(autoColumns(4, 1600, 300, 4 / 3)).toBe(4);
    expect(autoColumns(4, 300, 1600, 4 / 3)).toBe(1);
    expect(autoColumns(6, 1920, 800, 16 / 9)).toBe(3);
  });

  it("accounts for the image aspect ratio", () => {
    // Tall (rotated) images fit more columns in the same panel.
    expect(autoColumns(4, 1600, 800, 16 / 9)).toBe(2);
    expect(autoColumns(4, 1600, 800, 9 / 16)).toBe(4);
  });

  it("stacks vertically on a portrait phone when images stay nearly as large", () => {
    // Two columns would make each image only ~12% larger, but leave bands between the rows.
    expect(autoColumns(4, 390, 575, 4 / 3)).toBe(1);
    // Much larger images still win over the panel's shape.
    expect(autoColumns(6, 430, 700, 4 / 3)).toBe(2);
  });

  it("spreads into one row on a landscape phone", () => {
    expect(autoColumns(4, 844, 180, 4 / 3)).toBe(4);
  });

  it("never picks a column that only leaves cells empty", () => {
    expect(autoColumns(4, 900, 600, 1)).not.toBe(3);
  });
});

describe("fittedTracks", () => {
  it("sizes cells to the images, minus the gaps", () => {
    expect(fittedTracks(4, 1, 390, 575, 4 / 3, 1)).toEqual({ columnWidth: 190, rowHeight: 143 });
    expect(fittedTracks(4, 2, 801, 601, 4 / 3, 1)).toEqual({ columnWidth: 400, rowHeight: 300 });
  });

  it("is undefined for an unmeasured panel", () => {
    expect(fittedTracks(4, 2, 0, 0, 4 / 3, 1)).toBeUndefined();
  });

  it("is undefined when a track would be under a pixel wide", () => {
    expect(fittedTracks(8, 8, 10, 600, 4 / 3, 1)).toBeUndefined();
  });
});
