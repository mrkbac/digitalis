// SPDX-License-Identifier: MPL-2.0

import { DraggedMessagePath } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";

import {
  getDefaultPanelType,
  getOpenInPanels,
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
  panel("RawMessagesVirtual", { kind: "path" }, [], { hidden: true }),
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
    const offered = getOpenInPanels(PANELS, await loadOpenInSchemas(PANELS), paths);
    expect(offered.map((p) => p.type)).toEqual(expectedPanels);
    expect(getDefaultPanelType(offered)).toBe(expectedDefault);
  });
});
