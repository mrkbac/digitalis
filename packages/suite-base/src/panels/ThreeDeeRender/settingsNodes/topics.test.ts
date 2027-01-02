// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { imageProjectionSettingsNode, pointCloudSettingsNode, speedFieldOf } from "./topics";

const topic = { name: "/camera/depth" };
const fieldKeys = (config: Parameters<typeof imageProjectionSettingsNode>[1]) =>
  Object.keys(imageProjectionSettingsNode(topic, config, []).fields ?? {});

describe("imageProjectionSettingsNode image geometry", () => {
  it("defaults to raw for layouts without the setting", () => {
    const fields = imageProjectionSettingsNode(topic, {}, []).fields!;
    expect(fields.imageGeometry).toMatchObject({ value: "raw" });
    expect(
      imageProjectionSettingsNode(topic, { imageGeometry: "rectified" }, []).fields!.imageGeometry,
    ).toMatchObject({ value: "rectified" });
  });
});

describe("imageProjectionSettingsNode render modes", () => {
  it("shows distance and planar projection in the default mode", () => {
    expect(fieldKeys({})).toEqual([
      "cameraInfoTopic",
      "imageGeometry",
      "renderMode",
      "distance",
      "planarProjectionFactor",
      "color",
    ]);
  });

  it("offers the fixed frame and the given frames for plane projection", () => {
    const node = imageProjectionSettingsNode(topic, { renderMode: "planeProjection" }, [], {
      frameOptions: [{ label: "map", value: "map" }],
    });
    const frameField = node.fields!.projectionFrameId!;
    expect(frameField.input === "select" && frameField.options.map((o) => o.value)).toEqual([
      undefined,
      "map",
    ]);
    const distanceField = node.fields!.projectionDistance!;
    expect(distanceField.input === "number" && distanceField.min).toBe(1);
    expect(node.fields!.distance).toBeUndefined();
  });

  it("shows depth fields and color modes without an RGB topic", () => {
    const node = imageProjectionSettingsNode(topic, { renderMode: "pointCloud" }, [], {
      rgbTopicOptions: [{ label: "/camera/color", value: "/camera/color" }],
    });
    const fields = node.fields!;
    expect(Object.keys(fields)).toEqual(
      expect.arrayContaining(["distanceType", "pointSize", "customDepthScale", "siblingRgbTopic"]),
    );
    expect(fields.distanceType!.value).toBe("zAxis");
    expect(fields.colorMode!.value).toBe("colormap");
    const colorModes = fields.colorMode!.input === "select" ? fields.colorMode!.options : [];
    expect(colorModes.map((o) => o.value).sort()).toEqual(["colormap", "flat", "gradient"]);
    expect(fields.minValue).toBeDefined();
    const rgbField = fields.siblingRgbTopic!;
    expect(rgbField.input === "select" && rgbField.options.map((o) => o.value)).toEqual([
      undefined,
      "/camera/color",
    ]);
  });

  it("hides the color fields when an RGB topic colors the points", () => {
    const keys = fieldKeys({ renderMode: "pointCloud", siblingRgbTopic: "/camera/color" });
    expect(keys).not.toContain("colorMode");
    expect(keys).not.toContain("flatColor");
  });
});

describe("pointCloudSettingsNode decay point limit", () => {
  const cloud = { name: "/points", schemaName: "sensor_msgs/msg/PointCloud2" };

  const opts = { decayLimit: true };

  it("offers the limit only while accumulating", () => {
    expect(pointCloudSettingsNode(cloud, ["x"], {}, opts).fields?.decayMaxPoints).toBeUndefined();
    const field = pointCloudSettingsNode(cloud, ["x"], { decayTime: 5, decayMaxPoints: 3 }, opts)
      .fields?.decayMaxPoints;
    expect(field).toMatchObject({ input: "number", value: 3 });
    // Listed right below the decay time it limits
    const keys = Object.keys(
      pointCloudSettingsNode(cloud, ["x"], { decayTime: 5 }, opts).fields ?? {},
    );
    expect(keys.indexOf("decayMaxPoints")).toBe(keys.indexOf("decayTime") + 1);
  });

  it("leaves it out for topics without a decay ring (velodyne scans)", () => {
    expect(
      pointCloudSettingsNode(cloud, ["x"], { decayTime: 5 }).fields?.decayMaxPoints,
    ).toBeUndefined();
  });
});

describe("pointCloudSettingsNode camera color mode", () => {
  const cloud = { name: "/points", schemaName: "sensor_msgs/msg/PointCloud2" };
  const sources = { cameraTopics: ["/camera/color"] };

  it("leaves Camera out for layers without camera support", () => {
    const field = pointCloudSettingsNode(cloud, ["intensity"], {}).fields?.colorMode;
    expect(field).toMatchObject({
      options: expect.not.arrayContaining([expect.objectContaining({ value: "camera" })]),
    });
  });

  it("offers Camera as a color mode and displays the camera and fallback settings when active", () => {
    const inactive = pointCloudSettingsNode(cloud, ["intensity"], {}, sources).fields!;
    expect(inactive.colorMode).toMatchObject({
      value: "flat",
      options: expect.arrayContaining([expect.objectContaining({ value: "camera" })]),
    });
    expect(inactive.colorCameraTopic).toBeUndefined();

    const active = pointCloudSettingsNode(
      cloud,
      ["intensity"],
      { colorFromCamera: true, colorCameraTopic: "/camera/color", colorMode: "colormap" },
      sources,
    ).fields!;
    expect(active.colorMode?.value).toBe("camera");
    expect(active.colorCameraTopic?.value).toBe("/camera/color");
    expect(active.cameraFallbackColorMode?.value).toBe("colormap");
  });
  it("offers Hide unpainted points as a camera fallback", () => {
    const fields = pointCloudSettingsNode(
      cloud,
      ["intensity"],
      {
        colorFromCamera: true,
        hideUnpaintedCameraPoints: true,
      },
      sources,
    ).fields!;
    expect(fields.cameraFallbackColorMode).toMatchObject({
      value: "hide",
      options: expect.arrayContaining([expect.objectContaining({ value: "hide" })]),
    });
  });
});

describe("pointCloudSettingsNode computed fields", () => {
  const cloud = { name: "/points", schemaName: "sensor_msgs/msg/PointCloud2" };

  it("offers them to color by and to filter, and marks a wrong one", () => {
    const config = {
      colorMode: "colormap",
      computedFields: "distance = @norm; z.@abs; bad = q",
    } as const;
    const fields = pointCloudSettingsNode(cloud, ["x", "y", "z"], config).fields!;
    const { colorField, pointFilter, computedFields } = fields;
    expect(colorField?.input === "select" && colorField.options.map((o) => o.value)).toEqual([
      "x",
      "y",
      "z",
      "distance",
      "z.@abs",
      "_auto_distance",
    ]);
    expect(pointFilter).toMatchObject({ pointFields: ["x", "y", "z", "distance"] });
    expect(computedFields).toMatchObject({
      input: "messagepath",
      isComputedPointFields: true,
      pointFields: ["x", "y", "z"],
      pointTopic: "/points",
      error: "bad: No such field: q",
    });
  });

  it("doesn't offer them as packed colors", () => {
    const config = { colorMode: "rgb", computedFields: "far = @norm" } as const;
    const { colorField } = pointCloudSettingsNode(cloud, ["x", "rgb"], config).fields!;
    expect(colorField?.input === "select" && colorField.options.map((o) => o.value)).toEqual([
      "x",
      "rgb",
      "_auto_distance",
    ]);
  });
});

describe("speed arrows of a point cloud", () => {
  const cloud = { name: "/radar", schemaName: "sensor_msgs/PointCloud2" };

  it.each([
    [["x", "y", "z", "intensity"], undefined],
    [["x", "v", "velocity"], "velocity"],
    [["x", "Doppler"], "Doppler"],
    [["v_r", "v_r_compensated", "time"], "v_r_compensated"],
    [["vx", "vy", "RCS"], undefined],
  ])("guesses the speed among %s", (fields, expected) => {
    expect(speedFieldOf({}, fields)).toBe(expected);
  });

  it("keeps the chosen field", () => {
    expect(speedFieldOf({ speedField: "rate" }, ["velocity"])).toBe("rate");
  });

  it("shows the other settings only with arrows, and asks for a field if none fits", () => {
    const fieldsOf = (names: string[], { speedArrows }: { speedArrows: boolean }) =>
      pointCloudSettingsNode(cloud, names, { speedArrows }, { hasSpeedArrows: true }).fields!;
    expect(fieldsOf(["x", "velocity"], { speedArrows: false }).speedField).toBeUndefined();
    expect(fieldsOf(["x", "velocity"], { speedArrows: true }).speedField).toMatchObject({
      value: "velocity",
      error: undefined,
    });
    expect(fieldsOf(["x", "rcs"], { speedArrows: true }).speedField?.error).toBeDefined();
  });

  it("keeps a chosen speed field the cloud doesn't have, with an error", () => {
    const speedField = (names: string[]) =>
      pointCloudSettingsNode(
        cloud,
        names,
        { speedArrows: true, speedField: "velocity" },
        { hasSpeedArrows: true },
      ).fields!.speedField;
    expect(speedField(["x", "velocity"])?.error).toBeUndefined();
    expect(speedField(["x", "doppler"])).toMatchObject({
      value: "velocity",
      error: expect.stringContaining("velocity"),
    });
  });
});
