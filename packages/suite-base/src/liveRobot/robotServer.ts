// SPDX-License-Identifier: MPL-2.0

import type { ParentTransportFactory } from "@foxglove/embed";

import { randomUUID } from "@digitalis/suite-base/util/randomUUID";

import { drawCamera, IMAGE_SIZE } from "./camera";
import { scan } from "./lidar";
import * as messages from "./messages";
import type { Stamp } from "./messages";
import { createWriter, ros2Name, schemaText, type SchemaName } from "./schemas";
import { Simulation } from "./simulation";
import { createRandom, createWarehouse } from "./world";

const PROTOCOL = "foxglove.sdk.v1";
/** The protocol's code for a message in a binary frame, the same in both directions. */
const MESSAGE_DATA = 1;
const STEP_MS = 50;
/** A tab in the background wakes up rarely: the robot goes on from where it was. */
const MAX_STEP_SEC = 0.25;

type Topic = {
  topic: string;
  type: SchemaName;
  /** Sent every so many steps, or only when it changes and to each new subscriber. */
  every?: number;
  message: (stamp: Stamp) => unknown;
};

/** What clients may send, as JSON. */
type Command = {
  /** Of a stamped command. */
  twist?: Command;
  linear?: { x?: number };
  angular?: { z?: number };
  header?: { frame_id?: string };
  pose?: { position?: { x?: number; y?: number } };
};

type ClientMessage =
  | { op: "subscribe"; subscriptions: { id: number; channelId: number }[] }
  | { op: "unsubscribe"; subscriptionIds: number[] }
  | { op: "advertise"; channels: { id: number; topic: string }[] }
  | { op: "unadvertise"; channelIds: number[] };

/** Encodes the camera's picture as JPEG; undefined where the browser can't draw off screen. */
function createCamera():
  | ((draw: (context: OffscreenCanvasRenderingContext2D) => void) => Promise<Uint8Array>)
  | undefined {
  if (typeof OffscreenCanvas === "undefined") {
    return undefined;
  }
  const canvas = new OffscreenCanvas(IMAGE_SIZE.width, IMAGE_SIZE.height);
  const context = canvas.getContext("2d");
  if (!context) {
    return undefined;
  }
  return async (draw) => {
    draw(context);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 });
    return new Uint8Array(await blob.arrayBuffer());
  };
}

/**
 * A simulated robot that speaks the Foxglove WebSocket protocol, without a network. The returned
 * function opens a connection to it, in the shape the embed SDK takes as a source's `transport`.
 */
export function createRobotServer(): ParentTransportFactory {
  const sessionId = randomUUID();
  const simulation = new Simulation();
  const { robot } = simulation;
  const boxes = createWarehouse();
  const random = createRandom(11);
  const camera = createCamera();

  const mountedAt = (mount: { x: number; z: number }) => ({
    x: robot.x + Math.cos(robot.yaw) * mount.x,
    y: robot.y + Math.sin(robot.yaw) * mount.x,
    z: mount.z,
    yaw: robot.yaw,
  });
  const lidar = (stamp: Stamp) => {
    const people = simulation.people().map(({ x, y }) => ({ x, y, radius: 0.24, height: 1.75 }));
    return messages.pointCloud(stamp, scan(mountedAt(messages.LIDAR_MOUNT), boxes, people, random));
  };

  const topics: Topic[] = [
    {
      topic: "/tf",
      type: "tf2_msgs/TFMessage",
      every: 1,
      message: (t) => messages.transforms(t, robot),
    },
    { topic: "/tf_static", type: "tf2_msgs/TFMessage", message: messages.staticTransforms },
    {
      topic: "/robot_description",
      type: "std_msgs/String",
      message: () => ({ data: messages.ROBOT_DESCRIPTION }),
    },
    {
      topic: "/warehouse",
      type: "visualization_msgs/MarkerArray",
      message: (t) => messages.warehouse(t, boxes),
    },
    { topic: "/map", type: "nav_msgs/OccupancyGrid", message: messages.occupancyGrid },
    { topic: "/plan", type: "nav_msgs/Path", message: (t) => messages.plan(t, simulation.path) },
    {
      topic: "/load",
      type: "visualization_msgs/MarkerArray",
      message: (t) => messages.load(t, robot),
    },
    {
      topic: "/odom",
      type: "nav_msgs/Odometry",
      every: 1,
      message: (t) => messages.odometry(t, robot),
    },
    {
      topic: "/people",
      type: "visualization_msgs/MarkerArray",
      every: 2,
      message: (t) => messages.peopleMarkers(t, simulation.people()),
    },
    { topic: "/lidar/points", type: "sensor_msgs/PointCloud2", every: 2, message: lidar },
    {
      topic: "/battery",
      type: "sensor_msgs/BatteryState",
      every: 10,
      message: (t) => messages.batteryState(t, robot),
    },
    { topic: "/state", type: "std_msgs/String", every: 4, message: () => ({ data: robot.state }) },
    {
      topic: "/camera/camera_info",
      type: "sensor_msgs/CameraInfo",
      every: 2,
      message: messages.cameraInfo,
    },
  ];
  // Their messages are made as they happen
  const cameraTopic: Topic = {
    topic: "/camera/image/compressed",
    type: "sensor_msgs/CompressedImage",
    message: () => undefined,
  };
  const logTopic: Topic = {
    topic: "/rosout",
    type: "rcl_interfaces/Log",
    message: () => undefined,
  };
  const channels = [...topics, ...(camera ? [cameraTopic] : []), logTopic].map((topic, i) => ({
    ...topic,
    id: i + 1,
    write: createWriter(topic.type),
  }));
  const channelOf = (name: string) => channels.find(({ topic }) => topic === name);

  return ({ onOpen, onMessage, onClose }) => {
    /** Channel by subscription. */
    const subscriptions = new Map<number, number>();
    const commandTopics = new Map<number, string>();
    let isOpen = true;
    let steps = 0;
    let last = performance.now();
    let isCameraBusy = false;

    const now = () => {
      const milliseconds = Date.now();
      return {
        nanoseconds: BigInt(milliseconds) * 1_000_000n,
        stamp: { sec: Math.floor(milliseconds / 1000), nanosec: (milliseconds % 1000) * 1e6 },
      };
    };
    const sendJson = (message: { op: string; [key: string]: unknown }) => {
      onMessage(JSON.stringify(message) ?? "");
    };
    const frame = (subscription: number, time: bigint, payload: Uint8Array) => {
      const bytes = new Uint8Array(13 + payload.byteLength);
      const view = new DataView(bytes.buffer);
      view.setUint8(0, MESSAGE_DATA);
      view.setUint32(1, subscription, true);
      view.setBigUint64(5, time, true);
      bytes.set(payload, 13);
      onMessage(bytes.buffer);
    };
    /** Makes and sends a message, if anyone subscribed. */
    const send = (name: string, make?: (stamp: Stamp) => unknown) => {
      const channel = channelOf(name);
      const ids = Array.from(subscriptions).filter(([, id]) => id === channel?.id);
      if (!channel || ids.length === 0) {
        return;
      }
      const { nanoseconds, stamp } = now();
      const payload = channel.write((make ?? channel.message)(stamp));
      for (const [subscription] of ids) {
        frame(subscription, nanoseconds, payload);
      }
    };
    const sendCamera = async () => {
      const { id } = channelOf(cameraTopic.topic) ?? {};
      if (!camera || isCameraBusy || !Array.from(subscriptions.values()).includes(id ?? -1)) {
        return;
      }
      isCameraBusy = true;
      try {
        const { stamp } = now();
        const jpeg = await camera((context) => {
          const pose = mountedAt(messages.CAMERA_MOUNT);
          drawCamera(context, pose, boxes, simulation.people(), simulation.time);
        });
        if (isOpen) {
          send(cameraTopic.topic, () => messages.cameraImage(stamp, jpeg));
        }
      } finally {
        isCameraBusy = false;
      }
    };

    const step = () => {
      const time = performance.now();
      const before = { ...robot, path: simulation.path };
      simulation.step(Math.min(MAX_STEP_SEC, (time - last) / 1000));
      last = time;
      steps++;
      for (const { topic, every } of topics) {
        if (every != undefined && steps % every === 0) {
          send(topic);
        }
      }
      if (steps % 2 === 0) {
        void sendCamera();
      }
      if (simulation.path !== before.path) {
        send("/plan");
      }
      if (robot.isLoaded !== before.isLoaded) {
        send("/load");
      }
      if (robot.state !== before.state) {
        send("/state");
        const level = robot.state === "WAITING FOR PERSON" ? "warn" : "info";
        const battery = `battery ${Math.round(robot.battery)} %`;
        send(logTopic.topic, (stamp) =>
          messages.log(stamp, level, `${before.state} → ${robot.state}, ${battery}`),
        );
      }
      if (robot.delivered !== before.delivered) {
        send(logTopic.topic, (stamp) =>
          messages.log(stamp, "info", `Delivered box ${robot.delivered}`),
        );
      }
    };

    const receive = (message: ClientMessage) => {
      switch (message.op) {
        case "subscribe":
          for (const { id, channelId } of message.subscriptions) {
            subscriptions.set(id, channelId);
            const channel = channels.find((candidate) => candidate.id === channelId);
            if (channel && channel.every == undefined) {
              const { nanoseconds, stamp } = now();
              const latest = channel.message(stamp);
              if (latest != undefined) {
                frame(id, nanoseconds, channel.write(latest));
              }
            }
          }
          break;
        case "unsubscribe":
          for (const id of message.subscriptionIds) {
            subscriptions.delete(id);
          }
          break;
        case "advertise":
          for (const { id, topic } of message.channels) {
            commandTopics.set(id, topic);
          }
          break;
        case "unadvertise":
          for (const id of message.channelIds) {
            commandTopics.delete(id);
          }
          break;
      }
    };
    const receiveCommand = (topic: string | undefined, command: Command) => {
      if (topic === "/cmd_vel") {
        const { linear, angular } = command.twist ?? command;
        simulation.drive(linear?.x ?? 0, angular?.z ?? 0);
      } else if (topic === "/goal_pose") {
        const { x, y } = command.pose?.position ?? {};
        if (x == undefined || y == undefined) {
          return;
        }
        const isOnRobot = command.header?.frame_id === "base_link";
        const [cos, sin] = [Math.cos(robot.yaw), Math.sin(robot.yaw)];
        simulation.goTo(
          isOnRobot ? { x: robot.x + cos * x - sin * y, y: robot.y + sin * x + cos * y } : { x, y },
        );
      }
    };

    let timer: ReturnType<typeof setInterval> | undefined;
    // Like a real connection, it opens after the caller has it
    queueMicrotask(() => {
      if (!isOpen) {
        return;
      }
      onOpen(PROTOCOL);
      sendJson({
        op: "serverInfo",
        name: "Warehouse robot",
        sessionId,
        capabilities: ["clientPublish"],
        supportedEncodings: ["json"],
        metadata: { ROS_DISTRO: "jazzy" },
      });
      sendJson({
        op: "advertise",
        channels: channels.map(({ id, topic, type }) => ({
          id,
          topic,
          encoding: "cdr",
          schemaName: ros2Name(type),
          schemaEncoding: "ros2msg",
          schema: schemaText(type),
        })),
      });
      last = performance.now();
      timer = setInterval(step, STEP_MS);
    });

    return {
      send: (data) => {
        if (typeof data === "string") {
          receive(JSON.parse(data) as ClientMessage);
          return;
        }
        const view = ArrayBuffer.isView(data)
          ? new DataView(data.buffer, data.byteOffset, data.byteLength)
          : new DataView(data);
        if (view.getUint8(0) === MESSAGE_DATA) {
          const json = new TextDecoder().decode(
            new Uint8Array(view.buffer, view.byteOffset + 5, view.byteLength - 5),
          );
          receiveCommand(commandTopics.get(view.getUint32(1, true)), JSON.parse(json) as Command);
        }
      },
      close: () => {
        if (!isOpen) {
          return;
        }
        isOpen = false;
        clearInterval(timer);
        onClose({ code: 1000, reason: "", wasClean: true });
      },
    };
  };
}
