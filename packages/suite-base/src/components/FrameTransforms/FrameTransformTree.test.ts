// SPDX-License-Identifier: MPL-2.0

import { parseMessagePath } from "@digitalis/message-path";
import { simpleGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/simpleGetMessagePathDataItems";
import { fillInGlobalVariablesInPath } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import { MessageEvent } from "@digitalis/suite-base/players/types";

import { FrameTransformTree } from "./FrameTransformTree";
import { variablesWithFrames } from "./store";

const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

function eventOf(topic: string, schemaName: string, sec: number, message: unknown): MessageEvent {
  return { topic, schemaName, receiveTime: { sec, nsec: 0 }, message, sizeInBytes: 0 };
}

const tf = (parent: string, child: string, sec: number, x: number, rotation = IDENTITY) =>
  eventOf("/tf", "tf2_msgs/TFMessage", sec, {
    transforms: [
      {
        header: { frame_id: parent, stamp: { sec, nsec: 0 } },
        child_frame_id: child,
        transform: { translation: { x, y: 0, z: 0 }, rotation },
      },
    ],
  });

/** The robot drives 1 m per second along x, its sensor is 0.5 m in front and turned to the left */
const transforms = [
  tf("map", "base_link", 12, 12),
  tf("base_link", "sensor", 0, 0.5, { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }),
  tf("map", "base_link", 10, 10),
];

function read(path: string, message: unknown, events = transforms, variables = {}): unknown[] {
  const tree = new FrameTransformTree({ isComplete: true });
  tree.add(events);
  const filled = fillInGlobalVariablesInPath(
    parseMessagePath(path)!,
    variablesWithFrames(variables, { find: tree.find, version: 1 }),
  );
  return simpleGetMessagePathDataItems(eventOf("/a", "a", 11, message), filled);
}

const position = { x: 2, y: 0, z: 1 };
const header = { frame_id: "sensor", stamp: { sec: 11, nsec: 0 } };

const cloud = {
  header,
  width: 2,
  height: 1,
  point_step: 12,
  row_step: 24,
  is_bigendian: false,
  fields: ["x", "y", "z"].map((name, i) => ({ name, offset: i * 4, datatype: 7, count: 1 })),
  data: new Uint8Array(new Float32Array([2, 0, 1, 0, 3, 5]).buffer),
};

describe("FrameTransformTree", () => {
  it("places a value at the time of its message", () => {
    const [value] = read('/a.p.@in("map")', { header, p: position });
    expect(value).toEqual({
      x: expect.closeTo(11.5) as number,
      y: expect.closeTo(2) as number,
      z: expect.closeTo(1) as number,
    });
  });

  it("knows the frame of Foxglove's messages, with or without a slash", () => {
    const message = { frame_id: "/sensor", timestamp: { sec: 10, nsec: 0 }, p: position };
    expect(read('/a.p.@in("/map").x', message)).toEqual([expect.closeTo(10.5)]);
    expect(read("/a.p.@in($frame).x", message, transforms, { frame: "base_link" })).toEqual([
      expect.closeTo(0.5),
    ]);
  });

  it("leaves a value in its own frame, also without transforms", () => {
    expect(read('/a.p.@in("sensor")', { header, p: position }, [])).toEqual([position]);
  });

  it("has no value without a frame, time or transform", () => {
    expect(read('/a.p.@in("map").x', { p: position })).toEqual([]);
    expect(read('/a.p.@in("map").x', { header: { frame_id: "sensor" }, p: position })).toEqual([]);
    expect(read('/a.p.@in("odom").x', { header, p: position })).toEqual([]);
  });

  it("filters the points of a cloud and reads them", () => {
    expect(read('/a.points[:]{@in("map").x<9}.z', cloud)).toEqual([5]);
    expect(read('/a.points[:].@in("map").x', cloud)).toEqual([
      expect.closeTo(11.5),
      expect.closeTo(8.5),
    ]);
    expect(read('/a.points[:]{@in("map").y - 1>0}.z', cloud)).toEqual([1]);
  });

  it("selects nothing with a variable between two points", () => {
    const path = "/a.points[:]{z<(points[$start:3].z).@max}.z";
    expect(read(path, cloud, [], { start: 0.5 })).toEqual([]);
    expect(read(path, cloud, [], { start: 1 })).toEqual([1]);
  });

  it("starts from the pose of a foxglove.PointCloud", () => {
    const message = {
      frame_id: "base_link",
      timestamp: { sec: 10, nsec: 0 },
      pose: { position: { x: 100, y: 0, z: 0 }, orientation: IDENTITY },
      point_stride: 12,
      fields: ["x", "y", "z"].map((name, i) => ({ name, offset: i * 4, type: 7 })),
      data: cloud.data,
    };
    expect(read('/a.points[:]{@in("map").x>111}.z', message)).toEqual([1]);
    expect(read('/a.points[:].@in("map").x', message)).toEqual([112, 110]);
    expect(read('/a.pose.@in("map").position.x', message)).toEqual([110]);
    expect(read('/a.pose.position.@in("map").x', message)).toEqual([110]);
  });

  it("tells once that a transform that was missing is known", () => {
    const tree = new FrameTransformTree({ isComplete: false });
    tree.find({ header }, "map", undefined);
    tree.add([transforms[0]!, tf("map", "other", 11, 1)]);
    expect(tree.hasFoundMissing()).toBe(false);
    tree.add([transforms[1]!]);
    expect(tree.hasFoundMissing()).toBe(true);
    expect(tree.hasFoundMissing()).toBe(false);
    expect(tree.frames()).toEqual(["base_link", "map", "other", "sensor"]);
  });

  it("skips a transform without a valid time", () => {
    const tree = new FrameTransformTree({ isComplete: true });
    tree.add([tf("map", "lost", Infinity, 1), transforms[0]!]);
    expect(tree.frames()).toEqual(["base_link", "map"]);
  });
});
