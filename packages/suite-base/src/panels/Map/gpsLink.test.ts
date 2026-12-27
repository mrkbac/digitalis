// SPDX-License-Identifier: MPL-2.0

import { MessageEvent } from "@digitalis/suite";

import { GpsLinker, placeOnEarth } from "./gpsLink";
import { NavSatFixMsg } from "./types";

const EAST_M_PER_DEG = 111_320; // At the equator, on WGS 84
const NORTH_M_PER_DEG = 110_574;

const at = (sec: number) => ({ sec: 1_700_000_000 + sec, nsec: 0 });

function tf(sec: number, parent: string, child: string, x: number, y: number, yaw = 0) {
  return {
    topic: "/tf",
    schemaName: "foxglove.FrameTransform",
    receiveTime: at(sec),
    sizeInBytes: 0,
    message: {
      timestamp: at(sec),
      parent_frame_id: parent,
      child_frame_id: child,
      translation: { x, y, z: 0 },
      rotation: { x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) },
    },
  };
}

function fix(sec: number, east: number, north: number, frame = "gps"): MessageEvent<NavSatFixMsg> {
  return {
    topic: "/gps",
    schemaName: "sensor_msgs/NavSatFix",
    receiveTime: at(sec),
    sizeInBytes: 0,
    message: {
      header: { frame_id: frame, stamp: at(sec) },
      longitude: east / EAST_M_PER_DEG,
      latitude: north / NORTH_M_PER_DEG,
    },
  };
}

/**
 * The robot drives an L in its odometry frame, whose x axis points north and y west and which
 * starts 100 m east of 0, 0. The antenna sits 2 m ahead of the robot's center.
 */
function drive(count = 21) {
  const transforms = [tf(0, "base", "gps", 2, 0)];
  const fixes = [];
  for (let i = 0; i < count; i++) {
    const leg = i <= 10;
    const [x, y, yaw] = leg ? [i * 5, 0, 0] : [50, (i - 10) * 5, Math.PI / 2];
    transforms.push(tf(i, "odom", "base", x, y, yaw));
    const [ax, ay] = leg ? [x + 2, y] : [x, y + 2];
    fixes.push(fix(i, 100 - ay, ax));
  }
  return { transforms, fixes };
}

function linkerOf(transforms: MessageEvent[], fixes: MessageEvent<NavSatFixMsg>[]) {
  const linker = new GpsLinker();
  linker.add(transforms);
  linker.addFixes(fixes);
  return linker;
}

const problemOf = (linker: GpsLinker, frame: string) => {
  const link = linker.linkOf(frame);
  return "problem" in link ? link.problem : undefined;
};

describe("GpsLinker", () => {
  it("finds the place and direction of a frame that doesn't point east", () => {
    const { transforms, fixes } = drive();
    const link = linkerOf(transforms, fixes).linkOf("odom");
    if ("problem" in link) {
      throw new Error(link.problem);
    }
    expect(link.mismatch).toBeLessThan(0.05);
    // 30 m along x (north) and 10 m along y (west)
    const [lon, lat] = placeOnEarth(link, 30, 10);
    expect(lon * EAST_M_PER_DEG).toBeCloseTo(90, 0);
    expect(lat * NORTH_M_PER_DEG).toBeCloseTo(30, 0);
  });

  it("isn't thrown off by a wild fix", () => {
    const { transforms, fixes } = drive();
    fixes[4] = fix(4, 5000, 5000);
    const link = linkerOf(transforms, fixes).linkOf("odom");
    expect("problem" in link ? link.problem : link.mismatch).toBeLessThan(0.05);
  });

  it("places points of a frame that moves with the robot at their time", () => {
    const { transforms, fixes } = drive();
    const result = linkerOf(transforms, fixes).place("base", at(20).sec, [{ x: 10, y: 0, z: 0 }]);
    if ("problem" in result) {
      throw new Error(result.problem);
    }
    // At the end the robot is at x 50, y 50 and faces west: 10 m further west
    const [lon, lat] = result.places[0]!;
    expect(lon * EAST_M_PER_DEG).toBeCloseTo(40, 0);
    expect(lat * NORTH_M_PER_DEG).toBeCloseTo(50, 0);
  });

  it("says when transforms don't reach the GPS frame", () => {
    const { transforms, fixes } = drive();
    expect(problemOf(linkerOf([], fixes), "odom")).toBe(
      'No transform connects "odom" to the GPS frame "gps"',
    );
    expect(problemOf(linkerOf(transforms.slice(1), fixes), "odom")).toBe(
      'No transform connects "odom" to the GPS frame "gps"',
    );
    expect(problemOf(linkerOf(transforms, fixes), "map")).toBe(
      'No transform connects "map" to the GPS frame "gps"',
    );
  });

  it("says when there are no fixes, or they name no frame", () => {
    const { transforms } = drive();
    expect(problemOf(linkerOf(transforms, []), "odom")).toMatch(/no GPS fixes/);
    expect(problemOf(linkerOf(transforms, [fix(0, 0, 0, "")]), "odom")).toMatch(/don't name/);
  });

  it("doesn't guess a direction before the robot has moved", () => {
    const { transforms, fixes } = drive();
    const stands = fixes.map((_fix, i) => tf(i, "odom", "base", 0, 0));
    expect(problemOf(linkerOf([transforms[0]!, ...stands], fixes), "odom")).toMatch(
      /hasn't moved far enough/,
    );
  });

  it("refuses fixes that don't match the movement", () => {
    const { transforms, fixes } = drive();
    const elsewhere = fixes.map((_fix, i) => fix(i, i * 20, (i % 2) * 60));
    expect(problemOf(linkerOf(transforms, elsewhere), "odom")).toMatch(/doesn't match/);
  });

  it("only compares fixes from while the transforms were recorded", () => {
    const { transforms, fixes } = drive();
    const later = fixes.map((_fix, i) => fix(1000 + i, i, i));
    expect(problemOf(linkerOf(transforms, later), "odom")).toMatch(/different times/);
    const link = linkerOf(transforms, [...fixes, ...later]).linkOf("odom");
    expect("problem" in link ? link.problem : link.mismatch).toBeLessThan(0.05);
  });

  it("keeps a link until a transform or fix is added", () => {
    const { transforms, fixes } = drive();
    const linker = linkerOf(transforms, fixes);
    const link = linker.linkOf("odom");
    linker.add([{ ...fixes[0]!, schemaName: "nav_msgs/Odometry" }]);
    linker.addFixes([]);
    expect(linker.linkOf("odom")).toBe(link);
    linker.addFixes([fix(21, 50, 50)]);
    expect(linker.linkOf("odom")).not.toBe(link);
  });

  it("refuses fixes of an antenna that changes its frame", () => {
    const { transforms, fixes } = drive();
    const changed = [...fixes, fix(21, 50, 50, "other")];
    expect(problemOf(linkerOf(transforms, changed), "odom")).toMatch(/change the frame/);
  });

  it("doesn't place a path where a moving frame was at another time", () => {
    const { transforms, fixes } = drive();
    const result = linkerOf(transforms, fixes).place("base", at(30).sec, [{ x: 1, y: 0, z: 0 }]);
    expect(result).toEqual({ problem: expect.stringMatching(/from another time/) });
  });

  it("only compares the time under the latest parent of a frame that changed it", () => {
    const { transforms, fixes } = drive();
    const moved = transforms.map((event, i) =>
      i > 0 && i <= 8 ? tf(i - 1, "earlier", "base", i * 40, 0) : event,
    );
    const linker = linkerOf(moved, fixes);
    const link = linker.linkOf("odom");
    expect("problem" in link ? link.problem : link.mismatch).toBeLessThan(0.05);
    expect(problemOf(linker, "earlier")).toMatch(/No transform connects/);
  });
});
