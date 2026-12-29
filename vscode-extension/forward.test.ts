// SPDX-License-Identifier: MPL-2.0

import { once } from "node:events";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { forwardTo } from "./forward";

describe("forwardTo", () => {
  let robot: net.Server;
  let forward: Awaited<ReturnType<typeof forwardTo>>;

  beforeEach(async () => {
    robot = net.createServer((socket) => {
      socket.on("error", () => {});
      socket.on("data", (data) => socket.write(`echo ${data.toString()}`));
    });
    robot.listen(0, "127.0.0.1");
    await once(robot, "listening");
    forward = await forwardTo({ host: "127.0.0.1", port: (robot.address() as AddressInfo).port });
  });

  afterEach(() => {
    forward.dispose();
    robot.close();
  });

  it("passes data both ways", async () => {
    const client = net.connect(forward.port, "127.0.0.1");
    client.write("hello");
    const [answer] = (await once(client, "data")) as [Buffer];
    expect(answer.toString()).toBe("echo hello");
  });

  it("closes the connections when it ends", async () => {
    const client = net.connect(forward.port, "127.0.0.1");
    client.write("hello");
    await once(client, "data");
    forward.dispose();
    await once(client, "close");
    expect(client.destroyed).toBe(true);
  });

  it("closes the connection when the robot can't be reached, and works once it can", async () => {
    const { port } = robot.address() as AddressInfo;
    robot.close();
    await once(robot, "close");
    const refused = net.connect(forward.port, "127.0.0.1");
    refused.on("error", () => {});
    await once(refused, "close");

    robot.listen(port, "127.0.0.1");
    await once(robot, "listening");
    const client = net.connect(forward.port, "127.0.0.1");
    client.write("hi");
    const [answer] = (await once(client, "data")) as [Buffer];
    expect(answer.toString()).toBe("echo hi");
  });
});
