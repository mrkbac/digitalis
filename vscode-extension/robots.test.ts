// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from "vitest";

import { isValidRobot, parseRobotAddress } from "./robots";

describe("parseRobotAddress", () => {
  it.each([
    ["robot", "ws://robot:8765/", "foxglove-websocket"],
    [" 192.168.0.7:8765 ", "ws://192.168.0.7:8765/", "foxglove-websocket"],
    ["robot:9090", "ws://robot:9090/", "rosbridge-websocket"],
    ["ws://[::1]:8765", "ws://[::1]:8765/", "foxglove-websocket"],
    ["ws://robot:80", "ws://robot:80/", "foxglove-websocket"],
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

  it("keeps an address that is read twice", () => {
    for (const typed of ["robot:80", "robot", "robot:9090", "wss://robot"]) {
      const { url } = parseRobotAddress({ url: typed });
      expect(parseRobotAddress({ url }).url).toBe(url);
    }
  });

  it("tells saved robots without a usable address", () => {
    expect(isValidRobot({ url: "robot" })).toBe(true);
    expect(isValidRobot({ url: "http://robot" })).toBe(false);
    // Settings are typed by hand
    expect(isValidRobot(JSON.parse("{}"))).toBe(false);
  });
});
