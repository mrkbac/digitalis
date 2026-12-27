// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { MessageEvent } from "@digitalis/suite";
import {
  expandLocationFixes,
  fixLabel,
  hasFix,
  isValidMapMessage,
  readPositions,
} from "@digitalis/suite-base/panels/Map/support";
import { NavSatFixMsg, NavSatFixStatus } from "@digitalis/suite-base/panels/Map/types";

function navSat(status?: NavSatFixStatus): MessageEvent<NavSatFixMsg> {
  return {
    topic: "/fix",
    schemaName: "sensor_msgs/msg/NavSatFix",
    receiveTime: { sec: 0, nsec: 0 },
    sizeInBytes: 0,
    message: {
      latitude: 0,
      longitude: 0,
      altitude: 0,
      ...(status != undefined && { status: { status, service: 1 } }),
    },
  };
}

describe("hasFix / fixLabel", () => {
  it.each([
    [undefined, true, "unknown"],
    [NavSatFixStatus.STATUS_UNKNOWN, true, "unknown"],
    [NavSatFixStatus.STATUS_NO_FIX, false, "no fix"],
    [NavSatFixStatus.STATUS_FIX, true, "fix"],
    [NavSatFixStatus.STATUS_SBAS_FIX, true, "fix"],
    [NavSatFixStatus.STATUS_GBAS_FIX, true, "fix"],
  ])("status %s", (status, fix, label) => {
    expect(hasFix(navSat(status))).toBe(fix);
    expect(fixLabel(navSat(status))).toBe(label);
  });
});

describe("expandLocationFixes", () => {
  const event = (schemaName: string, message: unknown) =>
    ({
      topic: "/gps",
      schemaName,
      receiveTime: { sec: 1, nsec: 0 },
      message,
      sizeInBytes: 0,
    }) as MessageEvent;

  it("splits foxglove.LocationFixes into LocationFix messages and keeps other messages", () => {
    const fix = { latitude: 1, longitude: 2 };
    const other = event("foxglove.LocationFix", fix);
    const expanded = expandLocationFixes([
      other,
      event("foxglove_msgs/msg/LocationFixes", { fixes: [fix, { latitude: 3, longitude: 4 }] }),
      event("foxglove.LocationFixes", {}),
    ]);
    expect(expanded.map((e) => [e.schemaName, e.message])).toEqual([
      ["foxglove.LocationFix", fix],
      ["foxglove.LocationFix", fix],
      ["foxglove.LocationFix", { latitude: 3, longitude: 4 }],
    ]);
    expect(expanded[0]).toBe(other);
  });

  it("returns the input when there is nothing to expand", () => {
    const events = [event("sensor_msgs/NavSatFix", {})];
    expect(expandLocationFixes(events)).toBe(events);
  });
});

describe("readPositions", () => {
  const event = (schemaName: string, message: unknown) => ({
    topic: "/odom",
    schemaName,
    receiveTime: { sec: 5, nsec: 0 },
    sizeInBytes: 0,
    message,
  });

  it("reads ROS and Foxglove odometry", () => {
    const position = { x: 3, y: -4, z: 1 };
    const [ros, foxglove] = readPositions([
      event("nav_msgs/msg/Odometry", {
        header: { frame_id: "/odom", stamp: { sec: 1, nanosec: 0 } },
        pose: { pose: { position } },
      }),
      event("foxglove.Odometry", { frame_id: "odom", pose: { position } }),
    ]);
    expect(ros!.message).toEqual({ longitude: 3, latitude: -4, frame_id: "odom" });
    expect(foxglove!.message).toEqual(ros!.message);
  });

  it("leaves odometry without a position to be filtered out", () => {
    const [broken] = readPositions([event("nav_msgs/Odometry", {})]);
    expect(isValidMapMessage(broken!)).toBe(false);
  });
});

describe("isValidMapMessage", () => {
  const fixAt = (latitude: number) => {
    const event = navSat();
    return { ...event, message: { ...event.message, latitude } };
  };

  it.each([
    [90, true],
    [-90, true],
    [90.001, false],
    [-90.001, false],
    [NaN, false],
  ])("latitude %s: %s", (latitude, isValid) => {
    expect(isValidMapMessage(fixAt(latitude))).toBe(isValid);
  });

  it("allows odometry more than 90 m away, which is in meters", () => {
    expect(isValidMapMessage({ ...fixAt(120), schemaName: "nav_msgs/msg/Odometry" })).toBe(true);
  });
});
