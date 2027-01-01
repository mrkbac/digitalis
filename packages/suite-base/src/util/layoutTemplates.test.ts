// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import { getPanelTypeFromId, PANEL_TITLE_CONFIG_KEY, validateLayoutData } from "./layout";
import {
  automaticLayout,
  LAYOUT_TEMPLATES,
  LayoutTemplateId,
  showsNothingFrom,
  TemplateTopic,
  topicsWithMessages,
} from "./layoutTemplates";
import { getAllPanelIds, getLeafPanelIds, normalizeTabs } from "./tabLayout";

function build(id: LayoutTemplateId, topics: TemplateTopic[], datatypes: RosDatatypes = new Map()) {
  const template = LAYOUT_TEMPLATES.find((tmpl) => tmpl.id === id)!;
  const result = template.build(topics, datatypes);
  validateLayoutData(result.data);
  // Every panel in the tree has a config and vice versa.
  expect(Object.keys(result.data.configById).sort()).toEqual(getAllPanelIds(result.data).sort());
  // Shown the same right away as after it was stored
  expect(getAllPanelIds(normalizeTabs(result.data))).toEqual(getAllPanelIds(result.data));
  const panels = getLeafPanelIds(result.data).map((panelId) => ({
    type: getPanelTypeFromId(panelId),
    config: result.data.configById[panelId] as Record<string, unknown>,
  }));
  return { topics: result.topics, panels, types: panels.map((panel) => panel.type) };
}

const IMAGE = { name: "/camera/image", schemaName: "sensor_msgs/msg/CompressedImage" };
const IMAGE_2 = { name: "/camera2/image", schemaName: "foxglove.RawImage" };
const VIDEO = { name: "/camera3/video", schemaName: "foxglove.CompressedVideo" };
const POINTS = { name: "/points", schemaName: "sensor_msgs/msg/PointCloud2" };
const GRID = { name: "/grid", schemaName: "nav_msgs/msg/OccupancyGrid" };
const TF = { name: "/transforms", schemaName: "tf2_msgs/msg/TFMessage" };
const GPS = { name: "/gps", schemaName: "sensor_msgs/msg/NavSatFix" };
const DIAG = { name: "/diag", schemaName: "diagnostic_msgs/msg/DiagnosticArray" };
const LOG = { name: "/log", schemaName: "rcl_interfaces/msg/Log" };
const ODOM = { name: "/odom", schemaName: "pkg/Odom" };
const NO_SCHEMA = { name: "/raw" };

const DATATYPES: RosDatatypes = new Map([
  [
    "pkg/Odom",
    {
      definitions: [
        { name: "header", type: "std_msgs/Header", isComplex: true },
        { name: "speed", type: "float64" },
        { name: "MODE_AUTO", type: "uint8", isConstant: true, value: 1 },
        { name: "drive_mode", type: "uint8" },
        { name: "label", type: "string" },
        { name: "covariance", type: "float64", isArray: true },
        { name: "pose", type: "pkg/Pose", isComplex: true },
      ],
    },
  ],
  [
    "pkg/Pose",
    {
      definitions: [
        { name: "x", type: "float64" },
        { name: "y", type: "float64" },
      ],
    },
  ],
  [
    "std_msgs/Header",
    {
      definitions: [
        { name: "stamp", type: "time" },
        { name: "frame_id", type: "string" },
      ],
    },
  ],
]);

describe("camera template", () => {
  it("shows every compressed image and video topic in a grid next to the first one", () => {
    const { topics, panels } = build("camera", [VIDEO, POINTS, IMAGE_2, IMAGE]);
    expect(topics).toEqual(["/camera/image", "/camera3/video"]);
    expect(panels).toEqual([
      {
        type: "CameraGrid",
        config: {
          tiles: [
            expect.objectContaining({ topic: "/camera/image", visible: true }),
            expect.objectContaining({ topic: "/camera3/video" }),
          ],
        },
      },
      { type: "Image", config: { imageMode: { imageTopic: "/camera/image" } } },
    ]);
  });

  it("skips the grid for a single camera", () => {
    expect(build("camera", [IMAGE]).types).toEqual(["Image"]);
  });

  it("shows a raw image only in the image panel, never in the grid", () => {
    const { topics, panels } = build("camera", [IMAGE_2, { ...IMAGE_2, name: "/raw2" }]);
    expect(topics).toEqual(["/camera2/image"]);
    expect(panels).toEqual([
      { type: "Image", config: { imageMode: { imageTopic: "/camera2/image" } } },
    ]);
  });

  it("leaves an empty image panel when there are no images", () => {
    const { topics, panels } = build("camera", [POINTS]);
    expect(topics).toEqual([]);
    expect(panels).toEqual([{ type: "Image", config: {} }]);
  });
});

describe("navigation template", () => {
  it("shows scene topics in 3D and adds a map for GPS", () => {
    const { topics, panels } = build("navigation", [IMAGE, POINTS, GRID, TF, GPS]);
    expect(topics).toEqual(["/gps", "/grid", "/points", "/transforms"]);
    expect(panels).toEqual([
      {
        type: "3D",
        config: { topics: { "/grid": { visible: true }, "/points": { visible: true } } },
      },
      { type: "map", config: {} },
    ]);
  });

  it("keeps an empty 3D panel and no map when nothing matches", () => {
    const { topics, panels } = build("navigation", [IMAGE, NO_SCHEMA]);
    expect(topics).toEqual([]);
    expect(panels).toEqual([{ type: "3D", config: { topics: {} } }]);
  });
});

describe("diagnostics template", () => {
  it("adds diagnostics and log panels for matching topics", () => {
    const { topics, types } = build("diagnostics", [LOG, DIAG, IMAGE]);
    expect(topics).toEqual(["/diag", "/log"]);
    expect(types).toEqual(["DiagnosticSummary", "DiagnosticStatusPanel", "RosOut", "TopicHealth"]);
  });

  it("falls back to topic health alone", () => {
    const { topics, types } = build("diagnostics", [IMAGE]);
    expect(topics).toEqual([]);
    expect(types).toEqual(["TopicHealth"]);
  });
});

describe("signals template", () => {
  it("plots numeric fields and shows states, skipping headers, arrays and constants", () => {
    const { topics, panels } = build("signals", [ODOM, IMAGE, NO_SCHEMA], DATATYPES);
    expect(topics).toEqual(["/odom"]);
    expect(panels).toEqual([
      {
        type: "Plot",
        config: {
          paths: [
            { value: "/odom.speed", enabled: true, timestampMethod: "receiveTime" },
            { value: "/odom.pose.x", enabled: true, timestampMethod: "receiveTime" },
            { value: "/odom.pose.y", enabled: true, timestampMethod: "receiveTime" },
          ],
        },
      },
      {
        type: "Watch",
        config: {
          rows: [
            "/odom.drive_mode",
            "/odom.label",
            "/odom.speed",
            "/odom.pose.x",
            "/odom.pose.y",
          ].map((path) => expect.objectContaining({ path })),
        },
      },
      {
        type: "StateTransitions",
        config: {
          paths: [
            { value: "/odom.drive_mode", timestampMethod: "receiveTime" },
            { value: "/odom.label", timestampMethod: "receiveTime" },
          ],
        },
      },
    ]);
  });

  it("quotes topic names that need it", () => {
    const { panels } = build("signals", [{ ...ODOM, name: "/odom 2" }], DATATYPES);
    expect(panels[0]?.config.paths).toContainEqual(
      expect.objectContaining({ value: "`/odom 2`.speed" }),
    );
  });

  it("falls back to an empty plot when a definition refers to a missing type", () => {
    const broken: RosDatatypes = new Map([
      ["pkg/Odom", { definitions: [{ name: "pose", type: "pkg/Missing", isComplex: true }] }],
    ]);
    expect(build("signals", [ODOM], broken).panels).toEqual([
      { type: "Plot", config: { paths: [] } },
    ]);
  });

  it("leaves one empty plot when nothing matches", () => {
    const { topics, panels } = build("signals", [IMAGE, NO_SCHEMA], DATATYPES);
    expect(topics).toEqual([]);
    expect(panels).toEqual([{ type: "Plot", config: { paths: [] } }]);
  });
});

describe("overview template", () => {
  it("shows the scene first, then cameras, map and plots", () => {
    const { types, panels, topics } = build(
      "overview",
      [IMAGE, VIDEO, POINTS, TF, GPS, ODOM, LOG],
      DATATYPES,
    );
    expect(types).toEqual(["3D", "CameraGrid", "map", "Plot", "Plot", "RosOut"]);
    expect(panels[0]!.config.topics).toEqual({ "/points": { visible: true } });
    expect(topics).toEqual([
      "/camera/image",
      "/camera3/video",
      "/gps",
      "/log",
      "/odom",
      "/points",
      "/transforms",
    ]);
  });

  it("names a plot after what its series share", () => {
    const { panels } = build("overview", [GPS, ODOM], DATATYPES);
    const plot = panels.find(({ config }) => config[PANEL_TITLE_CONFIG_KEY] === "/odom.pose")!;
    expect(plot.config).toMatchObject({
      showLegend: true,
      paths: [
        { value: "/odom.pose.x", label: "x" },
        { value: "/odom.pose.y", label: "y" },
      ],
    });
  });

  it("puts something to stand on into a scene without scans or maps", () => {
    const layers = (topics: TemplateTopic[]) => build("overview", topics).panels[0]!.config.layers;
    expect(layers([TF])).toBeDefined();
    expect(layers([TF, POINTS])).toBeUndefined();
    expect(layers([TF, GRID])).toBeUndefined();
  });

  it("shows a recording of numbers as plots and states", () => {
    expect(build("overview", [ODOM], DATATYPES).types).toEqual([
      "Plot",
      "Plot",
      "StateTransitions",
    ]);
    // `build` also checks that no panel is left out of the tree
    expect(build("overview", [ODOM, DIAG, LOG], DATATYPES).types).toEqual([
      "Plot",
      "Plot",
      "StateTransitions",
      "DiagnosticSummary",
      "RosOut",
    ]);
  });

  it("shows texts as messages, not as states", () => {
    const text: RosDatatypes = new Map([
      ["pkg/Text", { definitions: [{ name: "data", type: "string" }] }],
    ]);
    const { types, panels } = build("overview", [{ name: "/say", schemaName: "pkg/Text" }], text);
    expect(types).toEqual(["RawMessages"]);
    expect(panels[0]!.config).toEqual({ topicPath: "/say" });
  });

  it("falls back to logs, then to the first topic's messages", () => {
    expect(build("overview", [LOG])).toMatchObject({ types: ["RosOut"], topics: ["/log"] });
    const { types, panels, topics } = build("overview", [NO_SCHEMA]);
    expect(topics).toEqual(["/raw"]);
    expect(types).toEqual(["RawMessages"]);
    expect(panels[0]!.config).toEqual({ topicPath: "/raw" });
  });

  it("has the same panel ids every time as an automatic layout", () => {
    const layout = () => automaticLayout([IMAGE, TF, ODOM], DATATYPES, { isLive: false });
    expect(getAllPanelIds(layout())).toEqual([
      "3D!auto1",
      "Image!auto1",
      "Tab!auto1",
      "Plot!auto1",
      "Plot!auto2",
    ]);
    expect(layout()).toEqual(layout());
  });
});

describe("topicsWithMessages", () => {
  it("leaves out empty topics when the source counts them", () => {
    expect(
      topicsWithMessages(
        [IMAGE, GPS, LOG],
        new Map([
          ["/gps", { numMessages: 3 }],
          ["/log", {}],
        ]),
      ),
    ).toEqual([GPS]);
    expect(topicsWithMessages([IMAGE, GPS], new Map())).toEqual([IMAGE, GPS]);
  });
});

describe("showsNothingFrom", () => {
  const layout = automaticLayout([IMAGE, POINTS, TF], new Map(), { isLive: false });

  it("counts topics panels read or are set up for, but not transforms", () => {
    expect(showsNothingFrom(layout, new Set(["/transforms"]), [GPS, TF])).toBe(true);
    expect(showsNothingFrom(layout, new Set(["/gps"]), [GPS, TF])).toBe(false);
    expect(showsNothingFrom(layout, new Set(), [IMAGE])).toBe(false);
    expect(showsNothingFrom(layout, new Set(), [{ name: "/camera", schemaName: "a/B" }])).toBe(
      true,
    );
  });
});
