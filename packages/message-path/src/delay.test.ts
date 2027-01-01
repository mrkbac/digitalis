// SPDX-License-Identifier: MPL-2.0

import { messageDelay } from "./delay";
import { applyModifier, modifierResultStructure, modifierSuggestions } from "./modifiers";
import type { MessagePathStructureItem, PrimitiveType } from "./types";

const received = { sec: 1_700_000_010, nsec: 100_000_000 };
const stamp = { sec: 1_700_000_009, nsec: 900_000_000 };

describe("messageDelay", () => {
  it.each([
    ["header stamp", { header: { stamp } }],
    ["ROS 2 header stamp", { header: { stamp: { sec: stamp.sec, nanosec: stamp.nsec } } }],
    ["Foxglove timestamp", { timestamp: stamp }],
    ["the stamp itself", stamp],
  ])("reads the %s", (_name, value) => {
    const delay = messageDelay(value, received);
    expect(delay).toEqual({ kind: "delay", seconds: expect.closeTo(0.2, 6) });
  });

  it("is negative for a stamp ahead of the receive time", () => {
    const ahead = { header: { stamp: { sec: received.sec + 2, nsec: received.nsec } } };
    expect(messageDelay(ahead, received)).toEqual({ kind: "delay", seconds: -2 });
  });

  it.each([
    [undefined],
    [5],
    [{}],
    [{ header: { frame_id: "map" } }],
    [{ header: { stamp: { sec: 0, nsec: 0 } } }],
    [{ timestamp: 1_700_000_009 }],
    [{ timestamp: { sec: Infinity, nsec: -Infinity } }],
    [{ timestamp: { sec: NaN, nsec: 0 } }],
  ])("has no delay without a set stamp: %j", (value) => {
    expect(messageDelay(value, received)).toEqual({ kind: "unstamped" });
  });

  it("does not compare wall-clock time with time since a start", () => {
    expect(messageDelay({ header: { stamp: { sec: 12, nsec: 0 } } }, received).kind).toBe(
      "otherClock",
    );
    expect(messageDelay({ header: { stamp } }, { sec: 12, nsec: 0 }).kind).toBe("otherClock");
    expect(messageDelay({ sec: 12, nsec: 0 }, { sec: 13, nsec: 0 })).toEqual({
      kind: "delay",
      seconds: 1,
    });
  });
});

describe(".@delay", () => {
  const modifier = { type: "modifier" as const, name: "delay", args: [], repr: "delay" };

  it("gives seconds, or no value when there is no real delay", () => {
    expect(applyModifier({ timestamp: stamp }, modifier, undefined, received)).toBeCloseTo(0.2, 6);
    expect(applyModifier({}, modifier, undefined, received)).toBeUndefined();
    expect(applyModifier({ timestamp: stamp }, modifier)).toBeUndefined();
  });

  it("fits stamps and messages with one", () => {
    const number = (primitiveType: PrimitiveType): MessagePathStructureItem => ({
      structureType: "primitive",
      primitiveType,
      datatype: "",
    });
    const message = (
      datatype: string,
      nextByName: Record<string, MessagePathStructureItem>,
    ): MessagePathStructureItem => ({ structureType: "message", datatype, nextByName });
    const time = message("time", { sec: number("uint32"), nsec: number("uint32") });
    const duration = message("duration", { sec: number("int32"), nsec: number("int32") });
    const stamped = message("Imu", { header: message("Header", { stamp: time }) });

    for (const input of [time, stamped, message("Log", { timestamp: time })]) {
      expect(modifierResultStructure(modifier, input)).toBeDefined();
      expect(modifierSuggestions(input, { streamModifiers: false })).toContain("delay()");
    }
    for (const input of [duration, number("float64"), message("Twist", { linear: stamped })]) {
      expect(modifierResultStructure(modifier, input)).toBeUndefined();
    }
  });
});
