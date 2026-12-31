// SPDX-License-Identifier: MPL-2.0

import { messagePathValues, topLevelFields } from "./expression";
import { createFrameTarget, FrameTransform } from "./frames";
import { parseMessagePath } from "./parseMessagePath";
import { MessagePath, MessagePathPart } from "./types";

// A quarter turn to the left around z, then 10 m along x
const TURN: FrameTransform = {
  rows: [0, -1, 0, 10, 1, 0, 0, 0, 0, 0, 1, 0],
  rotation: { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 },
};

/** `text` as after filling in the transforms */
function placed(text: string, seen: unknown[] = []): MessagePath {
  const path = parseMessagePath(text)!;
  const target = createFrameTarget("map", {
    version: 1,
    find: (message, frame, pose) => {
      seen.push([frame, pose]);
      return (message as { lost?: boolean }).lost === true ? undefined : TURN;
    },
  });
  const messagePath = path.messagePath.map((part): MessagePathPart =>
    part.type === "modifier" && part.name === "in"
      ? { ...part, args: [{ text: "map", target }] }
      : part,
  );
  return { ...path, messagePath, frameTargets: [target] };
}

describe(".@in", () => {
  it.each([
    ['/a.p.@in("map")', [{ x: 8, y: 1, z: 3 }]],
    ['/a.p.@in("map").x', [8]],
    ['/a.list[:].@in("map").y', [1, 5]],
    ['/a.p.@in("map").@norm(x, z)', [Math.hypot(8, 3)]],
    ['/a.pose.@in("map").position.x', [8]],
    ['/a.name.@in("map")', []],
  ])("reads %s", (text, expected) => {
    const p = { x: 1, y: 2, z: 3 };
    const message = {
      p,
      name: "a",
      list: [p, { x: 5, y: 0, z: 0 }],
      pose: { position: p, orientation: { x: 0, y: 0, z: 0, w: 1 } },
    };
    expect(messagePathValues(placed(text), message)).toEqual(expected);
  });

  it("turns the orientation of a pose", () => {
    const pose = { position: { x: 0, y: 0, z: 0 }, orientation: TURN.rotation };
    const [value] = messagePathValues(placed('/a.pose.@in("map").orientation'), { pose });
    // Two quarter turns are half a turn
    expect(value).toEqual({
      x: 0,
      y: 0,
      z: expect.closeTo(1) as number,
      w: expect.closeTo(0) as number,
    });
  });

  it("looks up the transform once per message", () => {
    const seen: unknown[] = [];
    const path = placed('/a.list[:].@in("map").x', seen);
    const list = [
      { x: 1, y: 2, z: 3 },
      { x: 2, y: 2, z: 3 },
    ];
    expect(messagePathValues(path, { list })).toEqual([8, 8]);
    expect(seen).toEqual([["map", undefined]]);
    expect(messagePathValues(path, { list, lost: true })).toEqual([]);
    expect(seen).toHaveLength(2);
  });

  it("has no value without transforms", () => {
    const message = { p: { x: 1, y: 2, z: 3 } };
    expect(messagePathValues(parseMessagePath('/a.p.@in("map").x')!, message)).toEqual([]);
  });

  it("reads the whole message, for its frame and time", () => {
    expect(topLevelFields(parseMessagePath('/a.p.@in("map").x')!)).toBeUndefined();
    expect(topLevelFields(parseMessagePath('/a.p[:]{@in("map").x<1}.x')!)).toBeUndefined();
    expect(topLevelFields(parseMessagePath("/a.p.x")!)).toEqual(["p"]);
  });
});
