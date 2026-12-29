// SPDX-License-Identifier: MPL-2.0

import { closestName } from "./closestName";

describe("closestName", () => {
  it.each([
    ["velocty", ["velocity", "position"], "velocity"],
    ["derivitive", ["derivative", "integral"], "derivative"],
    ["twsit", ["twist", "pose"], "twist"],
    ["value", ["values", "name"], "values"],
    ["Speed", ["speed"], "speed"],
    ["frameId", ["frame_id", "stamp"], "frame_id"],
    ["frameid", ["frame_id", "stamp"], "frame_id"],
    ["linear_veloctiy", ["linear_velocity", "angular_velocity"], "linear_velocity"],
    ["/odmo", ["/odom", "/tf"], "/odom"],
    ["odom", ["/odom", "/tf"], "/odom"],
    ["/imu/dat", ["/imu/data", "/imu/status"], "/imu/data"],
  ])("finds what %s was meant to be", (name, candidates, expected) => {
    expect(closestName(name, candidates)).toBe(expected);
  });

  it.each([
    ["y", ["x"]],
    ["position_y", ["position_x"]],
    ["max_speed", ["min_speed"]],
    ["wheel1", ["wheel2"]],
    ["/camera10/info", ["/camera1/info"]],
    ["decrease", ["increase"]],
    ["valid", ["invalid"]],
    ["left", ["right"]],
    ["speed", ["velocity"]],
    ["spe", ["speed"]],
    ["velx", ["vely"]],
    ["velx1", ["vely1"]],
    ["wheelspeedfl", ["wheelspeedrl"]],
    ["temp12a", ["temp1a2"]],
    ["joint_1_12", ["joint_11_2"]],
    ["/cam_1/0", ["/cam/10"]],
    // Two are as close
    ["stat", ["state", "stats"]],
    // The start of another one
    ["velocity_", ["velocity", "velocity_x"]],
    ["positions", ["position", "positions_raw"]],
    // Not wrong
    ["speed", ["Speed", "speed"]],
    ["", ["x"]],
  ])("does not guess for %s among %j", (name, candidates) => {
    expect(closestName(name, candidates)).toBeUndefined();
  });
});
