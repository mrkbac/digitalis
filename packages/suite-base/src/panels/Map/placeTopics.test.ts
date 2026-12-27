// SPDX-License-Identifier: MPL-2.0

import type { FeatureCollection, LineString } from "geojson";

import { MessageEvent } from "@digitalis/suite";

import { NavMessage } from "./features";
import { GpsLinker } from "./gpsLink";
import { type PlacedTrack, placeCurrent, placeTracks } from "./placeTopics";
import { readPositions } from "./support";
import { TrackStore } from "./track";

const at = (sec: number) => ({ sec: 1_700_000_000 + sec, nsec: 0 });
const event = (topic: string, schemaName: string, sec: number, message: unknown): MessageEvent => ({
  topic,
  schemaName,
  receiveTime: at(sec),
  sizeInBytes: 0,
  message,
});
const pose = (x: number, y: number) => ({
  position: { x, y, z: 0 },
  orientation: { x: 0, y: 0, z: 0, w: 1 },
});

const topics = [
  { name: "/gps", schemaName: "sensor_msgs/NavSatFix" },
  { name: "/odom", schemaName: "nav_msgs/Odometry" },
  { name: "/plan", schemaName: "nav_msgs/Path" },
];

/** A robot driving 50 m east along the equator; its odometry frame points east. */
function setup() {
  const linker = new GpsLinker();
  const odometry = new TrackStore("/odom");
  let last: NavMessage[] = [];
  for (let i = 0; i <= 10; i++) {
    const header = { frame_id: "odom", stamp: at(i) };
    linker.add([
      event("/tf", "tf2_msgs/TFMessage", i, {
        transforms: [
          {
            header,
            child_frame_id: "base",
            transform: { translation: { x: i * 5, y: 0, z: 0 }, rotation: pose(0, 0).orientation },
          },
        ],
      }),
    ]);
    linker.addFixes([
      event("/gps", "sensor_msgs/NavSatFix", i, {
        header: { frame_id: "base", stamp: at(i) },
        longitude: (i * 5) / 111_320,
        latitude: 0,
      }) as NavMessage,
    ]);
    last = readPositions([
      event("/odom", "nav_msgs/Odometry", i, { header, pose: { pose: pose(i * 5, 0) } }),
    ]) as NavMessage[];
    odometry.push(last[0]!);
  }
  const plan = event("/plan", "nav_msgs/Path", 10, {
    header: { frame_id: "odom", stamp: at(10) },
    poses: [{ pose: pose(50, 0) }, { pose: pose(50, 20) }],
  });
  return {
    linker,
    input: {
      enabledTopics: topics,
      stores: new Map([["/odom", odometry]]),
      currentNav: new Map([["/odom", last]]),
      currentPaths: new Map([["/plan", plan]]),
      cache: new Map<string, PlacedTrack>(),
    },
  };
}

describe("placeTracks and placeCurrent", () => {
  it("puts odometry and paths on the Earth", () => {
    const { linker, input } = setup();
    const stores = placeTracks({ ...input, linker });
    const { nav, paths, placements } = placeCurrent({ ...input, linker });
    const [lon, lat] = stores.get("/odom")!.lngLat(4);
    expect(lon * 111_320).toBeCloseTo(20, 1);
    expect(lat).toBeCloseTo(0, 6);
    expect(nav.get("/odom")![0]!.message.longitude * 111_320).toBeCloseTo(50, 1);
    const { features } = JSON.parse(paths[0]!.message.geojson) as FeatureCollection<LineString>;
    const line = features[0]!.geometry;
    expect(line.coordinates).toHaveLength(2);
    expect(line.coordinates[1]![0]! * 111_320).toBeCloseTo(50, 1);
    expect(line.coordinates[1]![1]! * 110_574).toBeCloseTo(20, 1);
    expect(placements.get("/odom")!.mismatch).toBeLessThan(0.05);
    expect(placements.has("/gps")).toBe(false);
  });

  it("keeps a placed track until it changes", () => {
    const { linker, input } = setup();
    const first = placeTracks({ ...input, linker }).get("/odom");
    expect(placeTracks({ ...input, linker }).get("/odom")).toBe(first);
    input.stores.get("/odom")!.push(input.currentNav.get("/odom")![0]!);
    expect(placeTracks({ ...input, linker }).get("/odom")!.length).toBe(12);
  });

  it("leaves out what can't be placed, and says why", () => {
    const { input } = setup();
    const linker = new GpsLinker();
    expect(placeTracks({ ...input, linker }).has("/odom")).toBe(false);
    const result = placeCurrent({ ...input, linker });
    expect(result.nav.has("/odom")).toBe(false);
    expect(result.paths).toEqual([]);
    expect(result.placements.get("/odom")!.problem).toMatch(/no GPS fixes/);
    expect(result.placements.get("/plan")!.problem).toMatch(/no GPS fixes/);
  });

  it("waits while the transforms are read", () => {
    const { input } = setup();
    const linker = undefined;
    expect(placeTracks({ ...input, linker }).has("/odom")).toBe(false);
    const result = placeCurrent({ ...input, linker });
    expect(result.placements.get("/odom")).toEqual({});
  });

  it("returns new stores on each call, as the ones given are changed in place", () => {
    const { input } = setup();
    const gpsOnly = { ...input, enabledTopics: topics.slice(0, 1), linker: undefined };
    const first = placeTracks(gpsOnly);
    expect(first).toEqual(input.stores);
    expect(first).not.toBe(input.stores);
    expect(placeTracks(gpsOnly)).not.toBe(first);
  });

  it("forgets the placed track of a topic that isn't shown any more", () => {
    const { linker, input } = setup();
    placeTracks({ ...input, linker });
    expect([...input.cache.keys()]).toEqual(["/odom"]);
    placeTracks({ ...input, linker, enabledTopics: topics.slice(0, 1), stores: new Map() });
    expect(input.cache.size).toBe(0);
  });

  it("refuses a topic that changes its frame", () => {
    const { linker, input } = setup();
    const [last] = input.currentNav.get("/odom")!;
    const other = { ...last!, message: { ...last!.message, frame_id: "map" } };
    input.stores.get("/odom")!.push(other);
    expect(placeTracks({ ...input, linker }).has("/odom")).toBe(false);
    const result = placeCurrent({ ...input, linker });
    expect(result.nav.has("/odom")).toBe(false);
    expect(result.placements.get("/odom")!.problem).toMatch(/frame changes/);
  });

  it("leaves out empty points of a path", () => {
    const { linker, input } = setup();
    const plan = input.currentPaths.get("/plan")!;
    const poses = [null, ...(plan.message as { poses: unknown[] }).poses];
    const currentPaths = new Map([
      ["/plan", { ...plan, message: { ...(plan.message as object), poses } }],
    ]);
    const { paths } = placeCurrent({ ...input, currentPaths, linker });
    expect(JSON.parse(paths[0]!.message.geojson).features[0].geometry.coordinates).toHaveLength(2);
  });
});
