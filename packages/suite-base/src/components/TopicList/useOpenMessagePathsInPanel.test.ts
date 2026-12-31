// SPDX-License-Identifier: MPL-2.0

import { DraggedMessagePath } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";
import { getBuiltin } from "@digitalis/suite-base/panels";
import { TRANSFORM_SCHEMAS } from "@digitalis/suite-base/panels/ThreeDeeRender/schemas";
import { getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import { OVERVIEW_TEMPLATE } from "@digitalis/suite-base/util/layoutTemplates";

import {
  getDefaultPanelType,
  getOpenInPanels,
  getPeekPanelType,
  loadOpenInSchemas,
} from "./useOpenMessagePathsInPanel";

function topic(name: string, rootSchemaName: string): DraggedMessagePath {
  return { path: name, rootSchemaName, isTopic: true, isLeaf: false, topicName: name };
}

function field(path: string, { isLeaf }: { isLeaf: boolean }): DraggedMessagePath {
  return { path, rootSchemaName: "foo/Bar", isTopic: false, isLeaf, topicName: "/foo" };
}

function panel(
  type: string,
  openIn: PanelInfo["openIn"],
  schemas: string[] = [],
  extra: Partial<PanelInfo> = {},
): PanelInfo {
  return {
    title: type,
    type,
    openIn,
    module: async () => await Promise.reject(new Error("not loaded")),
    docs: async () => await Promise.resolve({ default: { intro: "", schemas } }),
    ...extra,
  };
}

const PANELS = [
  panel("3D", { kind: "topic", multiple: true }, ["sensor_msgs/Image", "tf2_msgs/TFMessage"]),
  panel("Image", { kind: "topic" }, ["sensor_msgs/Image", "pkg/Annotations"], {
    docs: async () =>
      await Promise.resolve({
        default: {
          intro: "",
          schemas: ["sensor_msgs/Image", "pkg/Annotations"],
          openInSchemas: ["sensor_msgs/Image"],
        },
      }),
  }),
  panel("CameraGrid", { kind: "topic", multiple: true }, ["sensor_msgs/Image"]),
  panel("RosOut", { kind: "topic", multiple: true }, ["rosgraph_msgs/Log"]),
  panel("Gauge", { kind: "field" }),
  panel("Plot", { kind: "field", multiple: true }),
  panel("RawMessages", { kind: "path" }),
  panel("Watch", { kind: "path", multiple: true }),
  panel("Notes", undefined),
];

describe("getOpenInPanels / getDefaultPanelType", () => {
  it.each<[string, DraggedMessagePath[], string[], string]>([
    [
      "image topic",
      [topic("/cam", "sensor_msgs/Image")],
      ["3D", "Image", "CameraGrid", "RawMessages", "Watch"],
      "Image",
    ],
    [
      "two image topics",
      [topic("/a", "sensor_msgs/Image"), topic("/b", "sensor_msgs/Image")],
      ["3D", "CameraGrid", "Watch"],
      "CameraGrid",
    ],
    [
      "scene topics",
      [topic("/tf", "tf2_msgs/TFMessage"), topic("/cam", "sensor_msgs/Image")],
      ["3D", "Watch"],
      "3D",
    ],
    // Annotations are read by the Image panel but can't open one on their own
    [
      "annotation topic",
      [topic("/ann", "pkg/Annotations")],
      ["RawMessages", "Watch"],
      "RawMessages",
    ],
    [
      "log topic",
      [topic("/log", "rosgraph_msgs/Log")],
      ["RosOut", "RawMessages", "Watch"],
      "RosOut",
    ],
    [
      "one leaf field",
      [field("/foo.a", { isLeaf: true })],
      ["Gauge", "Plot", "RawMessages", "Watch"],
      "Plot",
    ],
    [
      "leaf fields",
      [field("/foo.a", { isLeaf: true }), field("/foo.b", { isLeaf: true })],
      ["Plot", "Watch"],
      "Plot",
    ],
    [
      "non-leaf field",
      [field("/foo.a", { isLeaf: false })],
      ["RawMessages", "Watch"],
      "RawMessages",
    ],
    ["unknown topic", [topic("/foo", "foo/Bar")], ["RawMessages", "Watch"], "RawMessages"],
    ["unknown topics", [topic("/foo", "foo/Bar"), topic("/b", "foo/Bar")], ["Watch"], "Watch"],
    ["nothing", [], [], "RawMessages"],
  ])("%s", async (_name, paths, expectedPanels, expectedDefault) => {
    const schemas = await loadOpenInSchemas(PANELS);
    expect(getOpenInPanels(PANELS, schemas, paths).map((p) => p.type)).toEqual(expectedPanels);
    expect(getDefaultPanelType(PANELS, schemas, paths)).toBe(expectedDefault);
  });
});

describe("the built-in panels' defaults", () => {
  const builtin = getBuiltin(((key: string) => key) as never);

  it.each([
    ["sensor_msgs/msg/PointCloud2", "3D"],
    ["foxglove.CompressedPointCloud", "3D"],
    ["point_cloud_interfaces/msg/CompressedPointCloud2", "3D"],
    ["sensor_msgs/msg/LaserScan", "3D"],
    ["grid_map_msgs/msg/GridMap", "3D"],
    ["nav_msgs/msg/Path", "3D"],
    ["nav_msgs/msg/Odometry", "3D"],
    ["sensor_msgs/msg/NavSatFix", "map"],
    ["foxglove.LocationFix", "map"],
    ["foxglove::LocationFix", "map"],
    ["foxglove.LocationFixes", "map"],
    ["foxglove.GeoJSON", "map"],
    ["sensor_msgs/msg/Image", "Image"],
    ["foxglove.CompressedVideo", "Image"],
    ["diagnostic_msgs/msg/DiagnosticArray", "DiagnosticSummary"],
    ["rcl_interfaces/msg/Log", "RosOut"],
    ["std_msgs/msg/String", "RawMessages"],
  ])("a %s topic opens in %s, as in the overview", async (schemaName, expected) => {
    const path = topic("/a", schemaName);
    const schemas = await loadOpenInSchemas(builtin);

    expect(getDefaultPanelType(builtin, schemas, [path])).toBe(expected);
    const overview = OVERVIEW_TEMPLATE.build([{ name: "/a", schemaName }], new Map()).data;
    expect(Object.keys(overview.configById).map(getPanelTypeFromId)).toEqual([expected]);
  });

  it.each([...TRANSFORM_SCHEMAS])(
    "a %s topic opens in 3D, is offered to Transform Tree and peeked at there",
    async (schemaName) => {
      const path = topic("/tf", schemaName);
      const schemas = await loadOpenInSchemas(builtin);

      expect(getDefaultPanelType(builtin, schemas, [path])).toBe("3D");
      expect(getOpenInPanels(builtin, schemas, [path]).map((p) => p.type)).toContain(
        "TransformTree",
      );
      expect(getPeekPanelType(builtin, schemas, path)).toBe("TransformTree");
    },
  );

  it("other topics are peeked at in the panel they open in", async () => {
    const schemas = await loadOpenInSchemas(builtin);
    expect(getPeekPanelType(builtin, schemas, topic("/a", "sensor_msgs/msg/Image"))).toBe("Image");
    expect(getPeekPanelType(builtin, schemas, topic("/a", "foo/Bar"))).toBe("RawMessages");
  });

  it.each([
    ["std_msgs/msg/String", "3D"],
    ["sensor_msgs/msg/JointState", "3D"],
    ["foxglove.LocationFix", "3D"],
    ["nav_msgs/msg/Odometry", "map"],
  ])("a %s topic is still offered to %s", async (schemaName, type) => {
    const schemas = await loadOpenInSchemas(builtin);
    const offered = getOpenInPanels(builtin, schemas, [topic("/a", schemaName)]);

    expect(offered.map((p) => p.type)).toContain(type);
  });
});
