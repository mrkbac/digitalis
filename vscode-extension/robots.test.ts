// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from "vitest";

import { parseRobotAddress } from "./robots";

describe("parseRobotAddress", () => {
  it.each([
    ["robot", "ws://robot:8765/", "foxglove-websocket"],
    [" 192.168.0.7:8765 ", "ws://192.168.0.7:8765/", "foxglove-websocket"],
    ["robot:9090", "ws://robot:9090/", "rosbridge-websocket"],
    ["ws://[::1]:8765", "ws://[::1]:8765/", "foxglove-websocket"],
    ["ws://robot:80", "ws://robot/", "foxglove-websocket"],
    [
      "wss://robot.example.com/bridge?a=1",
      "wss://robot.example.com/bridge?a=1",
      "foxglove-websocket",
    ],
  ])("reads %s", (typed, url, dataSource) => {
    expect(parseRobotAddress({ url: typed })).toMatchObject({ url, dataSource });
  });

  it("follows a given protocol", () => {
    expect(parseRobotAddress({ url: "robot", protocol: "rosbridge" })).toMatchObject({
      url: "ws://robot:9090/",
      dataSource: "rosbridge-websocket",
    });
    expect(parseRobotAddress({ url: "robot:9090", protocol: "foxglove" }).dataSource).toBe(
      "foxglove-websocket",
    );
  });

  it.each(["", "http://robot", "a b", "ws://"])("rejects %j", (typed) => {
    expect(() => parseRobotAddress({ url: typed })).toThrow("is not the address of a robot");
  });
});
