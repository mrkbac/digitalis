// SPDX-License-Identifier: MPL-2.0

import { parse } from "@foxglove/rosmsg";
import { MessageReader } from "@foxglove/rosmsg2-serialization";

import { createRobotServer } from "./robotServer";

type Channel = { id: number; topic: string; schemaName: string; schema: string; encoding: string };
type Received = { topic: string; message: Record<string, unknown>; time: bigint };

/** Speaks the protocol the way a client does, with its own reading of the messages. */
async function connect() {
  const texts: { op: string; channels?: Channel[]; [key: string]: unknown }[] = [];
  const received: Received[] = [];
  const topics = new Map<number, { topic: string; reader: MessageReader }>();
  const onOpen = vi.fn();
  const onClose = vi.fn();
  const connection = createRobotServer()({
    url: "robot",
    protocols: ["foxglove.sdk.v1"],
    onOpen,
    onClose,
    onError: vi.fn(),
    onMessage: (data) => {
      if (typeof data === "string") {
        texts.push(JSON.parse(data) as (typeof texts)[0]);
        return;
      }
      const view = new DataView(data as ArrayBuffer);
      expect(view.getUint8(0)).toBe(1);
      const { topic, reader } = topics.get(view.getUint32(1, true))!;
      received.push({
        topic,
        message: reader.readMessage(new Uint8Array(data as ArrayBuffer, 13)),
        time: view.getBigUint64(5, true),
      });
    },
  });
  await Promise.resolve();
  const channels = texts.find(({ op }) => op === "advertise")!.channels!;
  const subscribe = (...names: string[]) => {
    const subscriptions = names.map((name) => {
      const channel = channels.find(({ topic }) => topic === name)!;
      const reader = new MessageReader(parse(channel.schema, { ros2: true }));
      topics.set(channel.id + 100, { topic: name, reader });
      return { id: channel.id + 100, channelId: channel.id };
    });
    connection.send(JSON.stringify({ op: "subscribe", subscriptions })!);
  };
  const publish = (topic: string, message: unknown) => {
    connection.send(JSON.stringify({ op: "advertise", channels: [{ id: 7, topic }] })!);
    const json = new TextEncoder().encode(JSON.stringify(message));
    const frame = new Uint8Array(5 + json.length);
    frame[0] = 1;
    new DataView(frame.buffer).setUint32(1, 7, true);
    frame.set(json, 5);
    connection.send(frame);
  };
  const latest = (name: string) => received.findLast(({ topic }) => topic === name)?.message;
  return { texts, channels, received, subscribe, publish, latest, connection, onOpen, onClose };
}

describe("createRobotServer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_700_000_000_250 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("introduces itself like a ROS 2 bridge that takes commands", async () => {
    const { onOpen, texts, channels } = await connect();
    expect(onOpen).toHaveBeenCalledWith("foxglove.sdk.v1");
    expect(texts[0]).toMatchObject({
      op: "serverInfo",
      capabilities: ["clientPublish"],
      supportedEncodings: ["json"],
      metadata: { ROS_DISTRO: "jazzy" },
    });
    expect(channels.find(({ topic }) => topic === "/lidar/points")).toMatchObject({
      encoding: "cdr",
      schemaName: "sensor_msgs/msg/PointCloud2",
      schemaEncoding: "ros2msg",
    });
  });

  it("sends every topic in the format it advertises", async () => {
    const { channels, received, subscribe, latest, connection } = await connect();
    subscribe(...channels.map(({ topic }) => topic));
    await vi.advanceTimersByTimeAsync(500);
    // Scans take the longest to make, and a few are enough
    const lidar = channels.find(({ topic }) => topic === "/lidar/points")!;
    connection.send(JSON.stringify({ op: "unsubscribe", subscriptionIds: [lidar.id + 100] })!);
    await vi.advanceTimersByTimeAsync(19_500);

    // Without a canvas there is no camera picture
    expect(new Set(received.map(({ topic }) => topic))).toEqual(
      new Set(channels.map(({ topic }) => topic)),
    );
    expect(received[0]!.time).toBe(1_700_000_000_250_000_000n);
    expect(latest("/tf_static")).toMatchObject({
      transforms: [
        {
          header: { stamp: { sec: 1_700_000_000, nanosec: 250_000_000 }, frame_id: "map" },
          child_frame_id: "odom",
        },
        { child_frame_id: "lidar" },
        { child_frame_id: "camera" },
      ],
    });
    const map = latest("/map") as { info: { width: number; height: number }; data: Int8Array };
    expect(map.data).toHaveLength(map.info.width * map.info.height);
    const cloud = latest("/lidar/points") as { width: number; data: Uint8Array };
    expect(cloud.width).toBeGreaterThan(3000);
    expect(cloud.data).toHaveLength(cloud.width * 16);
    const states = received.filter(({ topic }) => topic === "/state");
    expect(states).toContainEqual(expect.objectContaining({ message: { data: "PICKING" } }));
    expect(latest("/rosout")).toMatchObject({ level: 20, name: "robot" });
  });

  it("sends only what is subscribed, and what stays the same only once", async () => {
    const { received, subscribe, connection, channels } = await connect();
    subscribe("/odom", "/robot_description");
    await vi.advanceTimersByTimeAsync(1000);
    const counts = Object.groupBy(received, ({ topic }) => topic);
    expect(Object.keys(counts).sort()).toEqual(["/odom", "/robot_description"]);
    expect(counts["/robot_description"]).toHaveLength(1);
    expect(counts["/odom"]).toHaveLength(20);

    const odom = channels.find(({ topic }) => topic === "/odom")!;
    connection.send(JSON.stringify({ op: "unsubscribe", subscriptionIds: [odom.id + 100] })!);
    received.length = 0;
    await vi.advanceTimersByTimeAsync(1000);
    expect(received).toEqual([]);
  });

  it("drives by hand and to a goal in the robot's frame", async () => {
    const { subscribe, publish, latest } = await connect();
    subscribe("/state", "/odom", "/plan");
    for (let i = 0; i < 20; i++) {
      const twist = { linear: { x: 0.4, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0.2 } };
      publish("/cmd_vel", i < 10 ? twist : { header: { frame_id: "base_link" }, twist });
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(latest("/state")).toEqual({ data: "MANUAL" });
    expect(latest("/odom")).toMatchObject({
      twist: { twist: { linear: { x: 0.4 }, angular: { z: 0.2 } } },
    });

    // The robot starts on its way along the middle aisle, so 2 m ahead is 2 m along x
    publish("/goal_pose", {
      header: { frame_id: "base_link" },
      pose: { position: { x: 2, y: 0, z: 0 } },
    });
    await vi.advanceTimersByTimeAsync(50);
    expect(latest("/state")).toEqual({ data: "DRIVING" });
    const poses = (latest("/plan") as { poses: { pose: { position: { x: number } } }[] }).poses;
    const odom = latest("/odom") as { pose: { pose: { position: { x: number } } } };
    const ahead = poses.at(-1)!.pose.position.x - odom.pose.pose.position.x;
    expect(ahead).toBeGreaterThan(1.5);
    expect(ahead).toBeLessThan(2.3);
  });

  it("stops with the connection", async () => {
    const { subscribe, received, connection, onClose } = await connect();
    subscribe("/tf");
    connection.close();
    connection.close();
    received.length = 0;
    await vi.advanceTimersByTimeAsync(1000);
    expect(received).toEqual([]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
