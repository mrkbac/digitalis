// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { SettingsTreeAction } from "@digitalis/suite";

import {
  applySettingsAction,
  buildSettingsTree,
  Config,
  FOLLOW_MOVE_EVENT,
  isTopicShown,
  normalizeConfig,
  shouldSaveView,
} from "./config";

const update = (path: string[], value: unknown): SettingsTreeAction =>
  ({
    action: "update",
    payload: { path, input: "string", value },
  }) as SettingsTreeAction;
const nodeAction = (id: string, path: string[]): SettingsTreeAction => ({
  action: "perform-node-action",
  payload: { id, path },
});

describe("normalizeConfig", () => {
  it("replaces saved values of the wrong type with the defaults", () => {
    const damaged = { layers: "osm", projection: null, disabledTopics: {}, topicConfig: [] };
    expect(normalizeConfig(damaged)).toEqual(normalizeConfig({}));
  });

  it("follows by jumping unless smooth follow is turned on", () => {
    const config = normalizeConfig({});
    expect(config.smoothFollow).toBe(false);
    const smooth = applySettingsAction(
      config,
      {
        action: "update",
        payload: { path: ["general", "smoothFollow"], input: "boolean", value: true },
      },
      [],
    );
    expect(smooth.smoothFollow).toBe(true);
    expect(normalizeConfig(smooth).smoothFollow).toBe(true);
  });

  it("hides the cursor coordinates, also in layouts saved while they were on by default", () => {
    expect(normalizeConfig({}).showCursorCoordinates).toBe(false);
    const saved: object = { showCoordinates: true };
    expect(normalizeConfig(saved).showCursorCoordinates).toBe(false);
    expect(normalizeConfig({ showCursorCoordinates: true }).showCursorCoordinates).toBe(true);
  });

  it("migrates Leaflet-era layouts", () => {
    expect(normalizeConfig({ layer: "map" }).layers).toMatchObject([{ source: "osm" }]);
    expect(normalizeConfig({ layer: "satellite" }).layers).toMatchObject([
      { source: "esri-imagery" },
    ]);
    expect(
      normalizeConfig({
        layer: "custom",
        customTileUrl: "https://t/{z}/{x}/{y}",
        maxNativeZoom: 20,
      }).layers,
    ).toMatchObject([
      {
        source: "custom",
        custom: { kind: "raster", url: "https://t/{z}/{x}/{y}", maxZoom: 20 },
      },
    ]);
  });

  it("reads the map and layers of a Foxglove layout", () => {
    const config = normalizeConfig({
      layer: "satellite",
      zoomLevel: 17,
      layers: [
        { type: "seamark", enabled: true, opacity: 1 },
        { type: "custom", enabled: false, opacity: 0.5, customTileUrl: "https://t/{z}/{x}/{y}" },
      ],
    });
    expect(config.zoomLevel).toBe(16);
    expect(config.layers).toEqual([
      {
        id: "layer-1",
        source: "custom",
        visible: false,
        opacity: 0.5,
        custom: { kind: "raster", url: "https://t/{z}/{x}/{y}" },
      },
      { id: "base", source: "esri-imagery", visible: true, opacity: 1 },
    ]);
    expect(normalizeConfig(config)).toEqual(config);
  });

  it("shows the base map of a Foxglove layout without layers over it", () => {
    const config = normalizeConfig({ layer: "satellite", zoomLevel: 17, layers: [] });
    expect(config).toMatchObject({ zoomLevel: 16, layers: [{ source: "esri-imagery" }] });
    expect(normalizeConfig({ zoomLevel: 17, layers: [] })).toMatchObject({
      zoomLevel: 17,
      layers: [],
    });
  });

  it("reads which part of a track a Foxglove layout shows", () => {
    const topicConfig = {
      "/a": { historyMode: "none", pointSize: 8 },
      "/b": { historyMode: "previous", timeWindowSeconds: 5 },
      "/c": { historyMode: "all", timeWindowSeconds: 5 },
      "/broken": null,
    };
    expect(normalizeConfig({ topicConfig }).topicConfig).toEqual({
      "/a": { history: "none", pointSize: 8 },
      "/b": { timeWindowSeconds: 5 },
      "/c": {},
    });
  });

  it("converts Leaflet zoom levels once", () => {
    expect(normalizeConfig({ layer: "map", zoomLevel: 17 }).zoomLevel).toBe(16);
    const layers = [{ id: "a", source: "osm", visible: true, opacity: 1 }];
    expect(normalizeConfig({ layer: "map", layers, zoomLevel: 17 }).zoomLevel).toBe(17);
  });

  it("gives new panels a vector base map and keeps saved layers", () => {
    expect(normalizeConfig({}).layers).toMatchObject([{ source: "ofm-liberty" }]);
    const layers = [{ id: "a", source: "osm", visible: false, opacity: 0.3 }];
    expect(normalizeConfig({ layer: "satellite", layers }).layers).toEqual(layers);
  });
});

describe("applySettingsAction", () => {
  const base: Config = normalizeConfig({});
  const apply = (config: Config, ...actions: SettingsTreeAction[]) =>
    actions.reduce((c, a) => applySettingsAction(c, a, []), config);

  it("asks for the unit once a heading path is set, and reports a path it can't use", () => {
    const fields = (path: string | undefined) => {
      const topic = { name: "/gps", schemaName: "sensor_msgs/NavSatFix" };
      const config = apply(base, update(["topics", "/gps", "headingPath"], path));
      return buildSettingsTree(config, [topic], [], new Map()).topics?.children?.["/gps"]?.fields;
    };
    expect(fields(undefined)?.headingFormat).toBeUndefined();
    expect(fields("/imu.yaw")?.headingFormat).toMatchObject({ value: "yaw-rad" });
    expect(fields("/imu.yaw")?.headingPath?.error).toBeUndefined();
    expect(fields("/imu.yaw.@derivative")?.headingPath?.error).toContain("derivative");
  });

  it("takes no heading path for positions in the robot's own frame, where yaw is no compass", () => {
    const topic = { name: "/odom", schemaName: "nav_msgs/Odometry" };
    const { topics } = buildSettingsTree(base, [topic], [], new Map());
    expect(topics?.children?.["/odom"]?.fields?.history).toBeDefined();
    expect(topics?.children?.["/odom"]?.fields?.headingPath).toBeUndefined();
  });

  it("sets a trail length and goes back to the whole track when it is emptied or 0", () => {
    const path = ["topics", "/gps", "timeWindowSeconds"];
    const trail = apply(base, update(path, 30));
    expect(trail.topicConfig["/gps"]?.timeWindowSeconds).toBe(30);
    expect(apply(trail, update(path, undefined)).topicConfig["/gps"]?.timeWindowSeconds).toBe(
      undefined,
    );
    expect(apply(trail, update(path, 0)).topicConfig["/gps"]?.timeWindowSeconds).toBe(undefined);
  });

  it("adds, reorders, and deletes layers", () => {
    let config = apply(base, nodeAction("add-layer", ["layers"]));
    expect(config.layers.map((l) => l.source)).toEqual(["esri-transportation", "ofm-liberty"]);
    config = apply(config, nodeAction("move-down", ["layers", "0"]));
    expect(config.layers.map((l) => l.source)).toEqual(["ofm-liberty", "esri-transportation"]);
    config = apply(config, {
      action: "reorder-node",
      payload: { path: ["layers", "1"], targetPath: ["layers", "0"] },
    });
    expect(config.layers.map((l) => l.source)).toEqual(["esri-transportation", "ofm-liberty"]);
    config = apply(config, nodeAction("delete-layer", ["layers", "0"]));
    expect(config.layers.map((l) => l.source)).toEqual(["ofm-liberty"]);
  });

  it("switches a layer to a custom or saved source", () => {
    let config = apply(base, update(["layers", "0", "source"], "custom:raster"));
    expect(config.layers[0]).toMatchObject({
      source: "custom",
      custom: { kind: "raster", url: "" },
    });
    config = apply(config, update(["layers", "0", "url"], " https://t/{z}/{x}/{y}.png "));
    expect(config.layers[0]!.custom!.url).toBe("https://t/{z}/{x}/{y}.png");

    const saved = [
      {
        kind: "dem" as const,
        url: "https://dem/{z}/{x}/{y}.png",
        encoding: "mapbox" as const,
      },
    ];
    // The option names the source, so a source remembered meanwhile can't shift the pick.
    const savedNow = [{ kind: "raster" as const, url: "https://other/{z}/{x}/{y}.png" }, ...saved];
    config = applySettingsAction(
      config,
      update(["layers", "0", "source"], "saved:dem|https://dem/{z}/{x}/{y}.png"),
      savedNow,
    );
    expect(config.layers[0]).toMatchObject({
      source: "custom",
      custom: saved[0],
    });
    // Elevation layers start with subtle shading.
    expect(config.layers[0]!.opacity).toBe(0.5);
  });

  it("lists a provider once and picks its style per layer", () => {
    const fields = (config: Config) =>
      buildSettingsTree(config, [], [], new Map()).layers?.children?.["0"]?.fields;
    const source = fields(base)?.source;
    const labels = source?.input === "select" ? source.options.map((o) => o.label) : [];
    expect(labels.filter((l) => l.startsWith("OpenFreeMap"))).toEqual(["OpenFreeMap (vector)"]);
    expect(labels.filter((l) => l.startsWith("Esri"))).toEqual(["Esri (raster)"]);

    let config = apply(base, update(["layers", "0", "style"], "ofm-dark"));
    expect(config.layers[0]!.source).toBe("ofm-dark");
    expect(fields(config)?.source?.value).toBe("ofm-liberty");
    // Re-picking the provider keeps the chosen style.
    config = apply(config, update(["layers", "0", "source"], "ofm-liberty"));
    expect(config.layers[0]!.source).toBe("ofm-dark");
    config = apply(config, update(["layers", "0", "source"], "osm"));
    expect(fields(config)?.style).toBeUndefined();
  });

  it("shows and hides vector feature groups, migrating roads-and-labels layers", () => {
    const legacy = normalizeConfig({
      layers: [
        {
          id: "a",
          source: "ofm-liberty",
          visible: true,
          opacity: 1,
          vectorContent: "lines-labels",
        },
      ],
    });
    let config = apply(legacy, update(["layers", "0", "show:labels"], false));
    expect(config.layers[0]).toMatchObject({
      hiddenGroups: ["areas", "buildings", "boundaries", "labels"],
      vectorContent: undefined,
    });
    config = apply(config, update(["layers", "0", "show:buildings"], "flat"));
    expect(config.layers[0]).toMatchObject({
      hiddenGroups: ["areas", "boundaries", "labels"],
      buildings3d: false,
    });
  });

  it("toggles topics and drops a hidden follow topic", () => {
    let config = apply(base, update(["general", "followTopic"], "/gps"));
    config = apply(config, update(["topics", "/gps", "visible"], false));
    expect(config.disabledTopics).toEqual(["/gps"]);
    expect(config.followTopic).toBe("");
    config = apply(config, update(["topics", "/gps", "history"], "line"));
    expect(config.topicConfig["/gps"]).toEqual({ history: "line" });
  });

  it("hides and shows all topics", () => {
    const followed = apply(base, update(["general", "followTopic"], "/gps"));
    const topics = [
      { name: "/gps", schemaName: "sensor_msgs/NavSatFix" },
      { name: "/b", schemaName: "foxglove.GeoJSON" },
      { name: "/odom", schemaName: "nav_msgs/Odometry" },
    ];
    const hideAll = {
      action: "perform-node-action",
      payload: { id: "hide-all", path: ["topics"] },
    };
    const hidden = applySettingsAction(followed, hideAll as SettingsTreeAction, [], topics);
    expect(hidden.disabledTopics).toEqual(["/gps", "/b"]);
    expect(hidden.shownFramedTopics).toEqual([]);
    expect(hidden.followTopic).toBe("");
    const showAll = {
      action: "perform-node-action",
      payload: { id: "show-all", path: ["topics"] },
    };
    const shown = applySettingsAction(hidden, showAll as SettingsTreeAction, [], topics);
    expect(shown.disabledTopics).toEqual([]);
    expect(shown.shownFramedTopics).toEqual(["/odom"]);
  });

  it("starts odometry hidden and turns it on and off", () => {
    const topic = { name: "/odom", schemaName: "nav_msgs/Odometry" };
    const path = ["topics", "/odom", "visible"];
    expect(isTopicShown(base, topic)).toBe(false);
    const shown = applySettingsAction(base, update(path, true), [], [topic]);
    expect(isTopicShown(shown, topic)).toBe(true);
    const followed = apply(shown, update(["general", "followTopic"], "/odom"));
    const hidden = applySettingsAction(followed, update(path, false), [], [topic]);
    expect(isTopicShown(hidden, topic)).toBe(false);
    expect(hidden.followTopic).toBe("");
    expect(hidden.disabledTopics).toEqual([]);
  });

  it("says why a topic can't be placed", () => {
    const topics = [{ name: "/odom", schemaName: "nav_msgs/Odometry" }];
    const tree = buildSettingsTree(
      { ...base, shownFramedTopics: ["/odom"] },
      topics,
      [],
      new Map(),
      { placements: new Map([["/odom", { problem: "No transform" }]]) },
    );
    expect(tree.topics?.children?.["/odom"]).toMatchObject({
      error: "No transform",
      fields: { placement: { value: "Not possible" }, accuracy: undefined },
    });
  });

  it("resets the camera when rotation is turned off", () => {
    const config = apply(
      { ...base, bearing: 30, pitch: 45 },
      update(["general", "allowRotation"], false),
    );
    expect(config).toMatchObject({
      allowRotation: false,
      bearing: 0,
      pitch: 0,
    });
  });
});

describe("buildSettingsTree", () => {
  it("only offers position topics to follow", () => {
    const tree = buildSettingsTree(
      normalizeConfig({}),
      [
        { name: "/gps", schemaName: "sensor_msgs/NavSatFix" },
        { name: "/fence", schemaName: "foxglove.GeoJSON" },
      ],
      [],
      new Map(),
    );
    const follow = tree.general?.fields?.followTopic;
    expect(follow?.input === "select" && follow.options.map((o) => o.value)).toEqual(["", "/gps"]);
    expect(tree.topics?.children?.["/fence"]?.fields?.history).toBeUndefined();
  });

  it("offers to forget sources and to clear offline maps separately", () => {
    const custom = { kind: "raster" as const, url: "https://a.com/{z}/{x}/{y}.png" };
    const ids = (saved: (typeof custom)[], savedMaps: { hasSavedMaps: boolean }) =>
      buildSettingsTree(normalizeConfig({}), [], saved, new Map(), savedMaps).layers?.actions?.map(
        (action) => action.type === "action" && action.id,
      );
    expect(ids([], { hasSavedMaps: false })).toEqual(["add-layer"]);
    expect(ids([custom], { hasSavedMaps: false })).toEqual(["add-layer", "forget-saved"]);
    expect(ids([], { hasSavedMaps: true })).toEqual(["add-layer", "clear-offline-maps"]);
  });

  it("accepts math modifiers in the color value path", () => {
    const tree = buildSettingsTree(
      normalizeConfig({
        topicConfig: { "/gps": { colorBy: "path", colorPath: "/speed.data.@mul(3.6)" } },
      }),
      [{ name: "/gps", schemaName: "sensor_msgs/NavSatFix" }],
      [],
      new Map(),
    );
    const field = tree.topics?.children?.["/gps"]?.fields?.colorPath;
    expect(field).toMatchObject({ supportsMathModifiers: true, error: undefined });
  });

  it.each([
    ["/speed.data.@sub(/ref.data)", "Fields of other topics"],
    ["/speed.data.@mul($scale)", "Variables"],
    ["/speed.items[$i].data", "Variables"],
    ["/speed.items[:]{id==$id}.data", "Variables"],
    ["/speed.items[:]{id==$id}.data * 3.6", "Variables"],
    ["/speed.data * $scale", "Variables"],
    ["/speed.data.@derivative", "@derivative works across messages"],
    ["/speed.data.@derivative.@mul($scale)", "@derivative works across messages"],
  ])("rejects %s in the color value path, which the track can't evaluate", (colorPath, error) => {
    const tree = buildSettingsTree(
      normalizeConfig({ topicConfig: { "/gps": { colorBy: "path", colorPath } } }),
      [{ name: "/gps", schemaName: "sensor_msgs/NavSatFix" }],
      [],
      new Map(),
    );
    const field = tree.topics?.children?.["/gps"]?.fields?.colorPath;
    expect(field?.error).toContain(error);
  });
});

describe("shouldSaveView", () => {
  it("saves user moves and skips follow moves while following", () => {
    expect(shouldSaveView({}, { followTopic: "/gps" })).toBe(true);
    expect(shouldSaveView({ ...FOLLOW_MOVE_EVENT }, { followTopic: "/gps" })).toBe(false);
  });

  it("saves a follow move that ends after Follow was turned off", () => {
    expect(shouldSaveView({ ...FOLLOW_MOVE_EVENT }, { followTopic: "" })).toBe(true);
  });
});
