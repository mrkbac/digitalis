// SPDX-License-Identifier: MPL-2.0

import { pickCameras, pickClouds, pickGrid, pickSignals } from "./overviewTopics";

const images = (...names: string[]) => names.map((name) => ({ name, isRaw: name.endsWith("raw") }));

describe("pickCameras", () => {
  it("shows each camera once, compressed rather than raw", () => {
    expect(
      pickCameras(
        images("/cam_front/image_raw", "/cam_front/image_raw/compressed", "/cam_back/image_raw"),
        { withRaw: true },
      ),
    ).toEqual(["/cam_front/image_raw/compressed", "/cam_back/image_raw"]);
  });

  it("leaves raw images out where a compressed one will do, but not the only camera", () => {
    const both = [
      { name: "/cam_back/image", isRaw: false },
      { name: "/cam_front/image", isRaw: true },
    ];
    expect(pickCameras(both, { withRaw: false })).toEqual(["/cam_back/image"]);
    expect(pickCameras(both.slice(1), { withRaw: false })).toEqual(["/cam_front/image"]);
  });

  it("prefers pictures for people over depth and thermal ones", () => {
    const withRaw = true;
    expect(
      pickCameras(images("/camera/depth", "/camera/left", "/camera/thermal"), { withRaw }),
    ).toEqual(["/camera/left"]);
    expect(pickCameras(images("/camera/depth", "/camera/thermal"), { withRaw })).toEqual([
      "/camera/depth",
    ]);
  });

  it("shows six cameras at most", () => {
    const names = Array.from({ length: 9 }, (_v, i) => `/cam_${i}/image`);
    expect(pickCameras(images(...names), { withRaw: true })).toEqual(names.slice(0, 6));
  });
});

describe("pickClouds", () => {
  it.each([
    [["/lidar/front", "/lidar/merged", "/lidar/rear"], ["/lidar/merged"]],
    [["/lidar/ground", "/lidar/points", "/lidar/points_filtered"], ["/lidar/points"]],
    [["/lidar/ground"], ["/lidar/ground"]],
    [[], []],
  ])("picks from %j", (clouds, expected) => {
    expect(pickClouds(clouds)).toEqual(expected);
  });
});

describe("pickGrid", () => {
  it.each([
    [["/global_costmap/costmap", "/map"], "/map"],
    [["/global_costmap/costmap", "/semantic_grid"], "/semantic_grid"],
    [["/local_costmap/costmap", "/global_costmap/costmap"], "/global_costmap/costmap"],
    [["/local_costmap/costmap"], "/local_costmap/costmap"],
    [[], undefined],
  ])("picks from %j", (grids, expected) => {
    expect(pickGrid(grids)).toBe(expected);
  });
});

describe("pickSignals", () => {
  const group = (topic: string, parent: string, ...fields: string[]) => ({
    topic,
    parent,
    paths: fields.map((field) => [topic, parent, field].filter(Boolean).join(".")),
  });
  const speed = group("/odom", "twist.twist.linear", "x", "y", "z");
  const turning = group("/odom", "twist.twist.angular", "x", "y", "z");
  const accel = group("/imu", "linear_acceleration", "x", "y", "z");

  it("puts motion first and different kinds of values next to each other", () => {
    const secondSpeed = group("/other_odom", "twist.twist.linear", "x");
    expect(pickSignals([turning, secondSpeed, accel, speed], 4)).toEqual([
      secondSpeed,
      accel,
      turning,
      speed,
    ]);
  });

  it("leaves out bookkeeping, set points and coordinates", () => {
    expect(
      pickSignals(
        [
          group("/imu", "orientation", "x", "w"),
          group("/cmd_vel", "linear", "x"),
          group("/gps/fix", "", "latitude", "longitude", "altitude"),
          group("/battery", "", "voltage", "stamp_ns", "seq"),
        ],
        4,
      ),
    ).toEqual([group("/gps/fix", "", "altitude"), group("/battery", "", "voltage")]);
  });

  it("takes the speed of a GPS receiver last", () => {
    const gps = group("/gps/vel", "linear", "x");
    expect(pickSignals([gps, speed], 1)).toEqual([speed]);
  });
});
