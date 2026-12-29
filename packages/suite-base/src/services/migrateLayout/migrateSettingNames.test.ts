// SPDX-License-Identifier: MPL-2.0

import { migrateSettingNames } from "./migrateSettingNames";

const migrate = (type: string, config: Record<string, unknown>) =>
  migrateSettingNames({ [`${type}!a`]: config })[`${type}!a`];

describe("migrateSettingNames", () => {
  it("renames the settings of a Plot and its series", () => {
    expect(
      migrate("Plot", {
        paths: [
          { value: "/a.x", enabled: true, interpolation: "step", xValue: "/a.t" },
          { value: "1", enabled: true, referenceLineDashed: false },
          { value: "2", enabled: true, referenceLineDashed: true },
          { value: "3", enabled: true, referenceLineDashed: undefined },
        ],
        timeWindow: "sliding",
        playheadPosition: "center",
        timestampFormat: "relativeToNow",
        axisScales: "equal",
        showYAxisGrid: false,
        plotMode: "fft",
      }),
    ).toEqual({
      paths: [
        { value: "/a.x", enabled: true, lineInterpolation: "step", xValuePath: "/a.t" },
        { value: "1", enabled: true, lineStyle: "solid" },
        { value: "2", enabled: true, lineStyle: "dashed" },
        { value: "3", enabled: true },
      ],
      timeWindowMode: "sliding",
      playbackBarPosition: "center",
      xAxisDisplayMethod: "relativeToNow",
      axisScalesMode: "lockedScales",
      showYAxisGridLines: false,
      plotMode: "fft",
    });
  });

  it("turns the second y axis of a Plot into the first secondary axis", () => {
    expect(
      migrate("Plot", {
        paths: [
          { value: "/a.x", enabled: true, axis: "primary" },
          { value: "/a.y", enabled: true, axis: "secondary" },
        ],
        y2AxisLabel: "m",
        minY2Value: 0,
        maxY2Value: undefined,
        showY2AxisLabels: false,
        showY2AxisGrid: true,
        y2AxisLogScale: true,
      }),
    ).toEqual({
      paths: [
        { value: "/a.x", enabled: true },
        { value: "/a.y", enabled: true, yAxisId: "secondary" },
      ],
      secondaryAxes: [
        {
          id: "secondary",
          label: "m",
          min: 0,
          showTickLabels: false,
          showGridLines: true,
          logScale: true,
        },
      ],
    });
  });

  it("gives a Plot an axis for its secondary series also when the axis had no settings", () => {
    expect(
      migrate("Plot", { paths: [{ value: "/a.y", enabled: true, axis: "secondary" }] }),
    ).toEqual({
      paths: [{ value: "/a.y", enabled: true, yAxisId: "secondary" }],
      secondaryAxes: [{ id: "secondary" }],
    });
  });

  it("shows series that don't say whether they are on, as Foxglove writes them", () => {
    expect(
      migrate("Plot", { paths: [{ value: "/a.x" }, { value: "/a.y", enabled: false }] }),
    ).toEqual({
      paths: [
        { value: "/a.x", enabled: true },
        { value: "/a.y", enabled: false },
      ],
    });
  });

  it("reads Foxglove's former right y axis", () => {
    expect(
      migrate("Plot", {
        paths: [
          { value: "/a.x", enabled: true },
          { value: "/a.y", enabled: true, useRightYAxis: true },
        ],
        rightYAxis: { label: "m", min: 1 },
      }),
    ).toEqual({
      paths: [
        { value: "/a.x", enabled: true },
        { value: "/a.y", enabled: true, yAxisId: "secondary" },
      ],
      secondaryAxes: [{ id: "secondary", label: "m", min: 1 }],
    });
  });

  it("prefers our former setting, which was in use, over an ignored one of the new name", () => {
    expect(
      migrate("Plot", {
        paths: [{ value: "/a.x", enabled: true, axis: "primary", yAxisId: "right" }],
        timeWindow: "sliding",
        timeWindowMode: "automatic",
        minY2Value: 2,
        secondaryAxes: [{ id: "right", label: "m", min: 1 }, { id: "other" }],
      }),
    ).toEqual({
      paths: [{ value: "/a.x", enabled: true }],
      timeWindowMode: "sliding",
      secondaryAxes: [{ id: "right", label: "m", min: 2 }, { id: "other" }],
    });
  });

  it("opens a Foxglove plot of only the latest values as one", () => {
    expect(migrate("Plot", { paths: [], xAxisVal: "custom", timeRange: "latest" })).toEqual({
      paths: [],
      xAxisVal: "currentCustom",
    });
    expect(migrate("Plot", { paths: [], xAxisVal: "timestamp", timeRange: "latest" })).toEqual({
      paths: [],
      xAxisVal: "timestamp",
    });
  });

  it("leaves a panel type named like a property of every object", () => {
    const configById = Object.fromEntries([["__proto__!a", { a: 1 }]]);
    expect(migrateSettingNames(configById)).toEqual(configById);
  });

  it("renames the settings of State Transitions, Gauge and Notes", () => {
    expect(migrate("StateTransitions", { paths: [{ value: "/a.s", display: "step" }] })).toEqual({
      paths: [{ value: "/a.s", displayMode: "step" }],
    });
    expect(migrate("Gauge", { displayMode: "arc" })).toEqual({ style: "dial" });
    expect(migrate("Gauge", { displayMode: "slider" })).toEqual({ style: "bar" });
    expect(migrate("Gauge", { displayMode: "roll" })).toEqual({ style: "roll" });
    expect(migrate("Notes", { text: "# Hi", fontSize: 13 })).toEqual({
      markdown: "# Hi",
      fontSize: 13,
    });
  });

  it("renames the settings of Map and Teleop", () => {
    expect(
      migrate("map", {
        topicStyles: { "/gps": { history: "line", pointSize: 4, trailSeconds: 30 } },
      }),
    ).toEqual({
      topicConfig: { "/gps": { history: "line", pointSize: 8, timeWindowSeconds: 30 } },
    });
    const topicConfig = { "/gps": { pointSize: 8 } };
    expect(migrate("map", { topicStyles: {}, topicConfig })).toEqual({ topicConfig });

    expect(migrate("Teleop", { stopOnRelease: false, stopButton: "x" })).toEqual({
      autoSendStopOnRelease: false,
      gamepadStopButton: "x",
    });
    const stopButton = { field: "linear-x", value: 0 };
    expect(migrate("Teleop", { stopButton })).toEqual({ stopButton });
  });

  it("drops the dash setting left on a series that was a reference line", () => {
    expect(
      migrate("Plot", { paths: [{ value: "/a.x", enabled: true, referenceLineDashed: true }] }),
    ).toEqual({ paths: [{ value: "/a.x", enabled: true }] });
  });

  it("renames the settings of 3D topics", () => {
    expect(
      migrate("3D", {
        scene: { transforms: { axisScale: 2, lineWidth: 1 }, syncTimestamps: true },
        topics: {
          "/grid": { visible: true, interpolation: "nearest", lighting: false, sync: true },
          "/depth": {
            renderMode: "depth",
            rgbTopic: "/color",
            depthScale: 0.01,
            depthDistanceType: "z",
          },
          "/image": { renderMode: "plane", projectionDistance: 5, sync: false },
          "/voxels": { bitColorMode: "type", markedPresentColor: "#ff0000" },
          "/points": { pointShape: "cube", showOutlines: true },
          "/markers": { showOutlines: false },
          "/broken": undefined,
        },
      }),
    ).toEqual({
      scene: { transforms: { axisSize: 2, lineWidth: 1 } },
      synchronize: true,
      syncedTopics: { "/grid": true, "/image": false },
      topics: {
        "/grid": { visible: true, interpolationMethod: "nearestNeighbor", useLighting: false },
        "/depth": {
          renderMode: "pointCloud",
          siblingRgbTopic: "/color",
          customDepthScale: 0.01,
          distanceType: "zAxis",
        },
        "/image": { renderMode: "planeProjection", projectionDistance: 5 },
        "/voxels": { colorMode: "by type", markedAndPresentColor: "#ff0000" },
        "/points": { pointShape: "cube", cubeOutline: true },
        "/markers": { showOutlines: false },
        "/broken": undefined,
      },
    });
  });

  it("reads the 3D settings that Foxglove stores elsewhere", () => {
    expect(
      migrate("3D", {
        cameraState: { distance: 5, logDepth: true },
        topics: {
          "/gridmap": {
            colorMode: "colorMap",
            colorGradient: ["#000", "#fff"],
            elevationMode: "flat",
            elevationLayer: "height",
          },
        },
      }),
    ).toEqual({
      cameraState: { distance: 5 },
      scene: { logDepth: true },
      topics: {
        "/gridmap": { colorMode: "colormap", gradient: ["#000", "#fff"], elevationLayer: "" },
      },
    });
  });

  it("keeps the elevation layer that a layout of this app shows", () => {
    const config = { topics: { "/gridmap": { elevationMode: "flat", elevationLayer: "height" } } };
    expect(migrateSettingNames({ "3D!a": config }, { isOwnLayout: true })).toEqual({
      "3D!a": { topics: { "/gridmap": { elevationLayer: "height" } } },
    });
  });

  it("moves where the scene is on the globe out of the 3D map layer", () => {
    expect(
      migrate("3D", {
        layers: {
          map: { layerId: "lichtblick.Map", locationTopic: "/gps", enuFrame: "map", zOffset: 1 },
          other: { layerId: "lichtblick.Map", locationTopic: "/gps2" },
          hidden: { layerId: "lichtblick.Map", visible: false },
        },
      }),
    ).toEqual({
      locationFixTopic: "/gps",
      enuFrameId: "map",
      layers: {
        map: { layerId: "lichtblick.Map", zOffset: 1 },
        other: { layerId: "lichtblick.Map" },
        hidden: { layerId: "lichtblick.Map", visible: false },
      },
    });
  });

  it("ignores where a hidden 3D map was, as only the first visible one was shown", () => {
    expect(
      migrate("3D", {
        layers: {
          old: { layerId: "lichtblick.Map", visible: false, locationTopic: "/old", enuFrame: "a" },
          used: { layerId: "lichtblick.Map", visible: true, locationTopic: "/used" },
        },
      }),
    ).toMatchObject({ locationFixTopic: "/used" });
    expect(
      migrate("3D", {
        layers: {
          used: { layerId: "lichtblick.Map" },
          old: { layerId: "lichtblick.Map", visible: false, locationTopic: "/old" },
        },
      }),
    ).not.toHaveProperty("locationFixTopic");
  });

  it("prefers the 3D and Image settings in use over ones imported from Foxglove earlier", () => {
    expect(
      migrate("3D", {
        cameraState: { logDepth: false },
        scene: { logDepth: true },
        locationFixTopic: "/imported",
        layers: { map: { layerId: "lichtblick.Map", locationTopic: "/used" } },
        topics: { "/a": { colorGradient: ["#000", "#111"], gradient: ["#fff", "#eee"] } },
      }),
    ).toEqual({
      cameraState: {},
      scene: { logDepth: true },
      locationFixTopic: "/used",
      layers: { map: { layerId: "lichtblick.Map" } },
      topics: { "/a": { gradient: ["#fff", "#eee"] } },
    });
    expect(migrate("Image", { synchronize: false, imageMode: { synchronize: true } })).toEqual({
      imageMode: { synchronize: true },
    });
  });

  it("opens Foxglove's map layers as one map, the highest on top", () => {
    const url = "https://tiles.example.com/{z}/{x}/{y}.png";
    expect(
      migrate("3D", {
        layers: {
          grid: { layerId: "foxglove.Grid", size: 10 },
          street: { layerId: "foxglove.TiledMap", serverConfig: "map", zPosition: -1, order: 2 },
          own: {
            layerId: "foxglove.TiledMap",
            serverConfig: "custom",
            customMapTileServer: url,
            opacity: 0.5,
            visible: false,
          },
          chart: { layerId: "foxglove.TiledMap", serverConfig: "isobaths" },
        },
      }),
    ).toEqual({
      layers: {
        grid: { layerId: "foxglove.Grid", size: 10 },
        street: {
          layerId: "lichtblick.Map",
          instanceId: "street",
          label: "Map",
          order: 2,
          visible: true,
          zOffset: -1,
          layers: [
            {
              id: "own",
              source: "custom",
              custom: { kind: "raster", url },
              visible: false,
              opacity: 0.5,
            },
            { id: "street", source: "osm", visible: true, opacity: 1 },
          ],
        },
      },
    });
  });

  it("turns the overlays of an Image panel into Foxglove's list, in the same order", () => {
    expect(
      migrate("Image", {
        synchronize: true,
        imageMode: {
          imageTopic: "/image",
          overlays: {
            "/mask": { visible: true, blendMode: "multiply", alphaMode: "white" },
            "/depth": { visible: false, blendMode: "additive", alphaMode: "alpha" },
            "/gone": undefined,
          },
        },
      }),
    ).toEqual({
      imageMode: {
        imageTopic: "/image",
        synchronize: true,
        overlayTopics: [
          {
            id: "/mask",
            topic: "/mask",
            order: 0,
            visible: true,
            blendMode: "multiply",
            pixelAlphaMode: "white-transparent",
          },
          {
            id: "/depth",
            topic: "/depth",
            order: 1,
            visible: false,
            blendMode: "add",
            pixelAlphaMode: "none",
          },
        ],
      },
    });
  });

  it("keeps converted 3D and Image panels as they are", () => {
    const configById = {
      "3D!a": {
        cameraState: { distance: 5 },
        scene: { logDepth: true, transforms: { axisSize: 1 } },
        synchronize: true,
        syncedTopics: { "/a": true },
        topics: { "/a": { visible: true, colorMode: "colormap" } },
        layers: { map: { layerId: "lichtblick.Map", layers: [] } },
      },
      "Image!b": {
        imageMode: { synchronize: true, overlayTopics: [{ id: "a", topic: "/a", order: 0 }] },
      },
    };
    const result = migrateSettingNames(configById);
    expect(result["3D!a"]).toBe(configById["3D!a"]);
    expect(result["Image!b"]).toBe(configById["Image!b"]);
  });

  it("keeps the title a user gave any panel", () => {
    expect(migrate("Extension.panel", { lichtblickPanelTitle: "Speed" })).toEqual({
      foxglovePanelTitle: "Speed",
    });
  });

  it("keeps configs without former names as they are, also when run again", () => {
    const migrated = migrateSettingNames({
      "Plot!a": {
        paths: [{ value: "/a.y", enabled: true, axis: "secondary", interpolation: "step" }],
        timeWindow: "fixed",
      },
      "Gauge!a": { displayMode: "arc" },
      "RosOut!a": { displayMode: "arc" },
    });
    expect(migrated["RosOut!a"]).toEqual({ displayMode: "arc" });
    const again = migrateSettingNames(migrated);
    for (const id of Object.keys(migrated)) {
      expect(again[id]).toBe(migrated[id]);
    }
  });

  it("tolerates malformed configs", () => {
    expect(migrate("Plot", { paths: "none" })).toEqual({ paths: "none" });
    expect(migrate("StateTransitions", { paths: [undefined, 3] })).toEqual({
      paths: [undefined, 3],
    });
  });
});
