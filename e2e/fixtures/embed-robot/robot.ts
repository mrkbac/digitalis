// SPDX-License-Identifier: MPL-2.0

/** What `@foxglove/embed` gives a source's `transport`, and what it wants back. */
type Callbacks = {
  onOpen: (protocol: string) => void;
  onMessage: (data: string | ArrayBuffer) => void;
  onClose: (event: { code: number; reason: string; wasClean: boolean }) => void;
};
type Connection = {
  send: (data: string | ArrayBuffer | ArrayBufferView) => void;
  close: () => void;
};

type ClientMessage =
  | { op: "subscribe"; subscriptions: { id: number; channelId: number }[] }
  | { op: "unsubscribe"; subscriptionIds: number[] }
  | { op: "advertise"; channels: { id: number; topic: string }[] }
  | { op: "unadvertise"; channelIds: number[] };

/** The protocol's code for a message in a binary frame, the same in both directions. */
const MESSAGE_DATA = 1;
const CHANNELS = [
  { id: 1, topic: "/state", property: "data", type: "string" },
  { id: 2, topic: "/speed", property: "data", type: "number" },
];
/** The robot goes back to work this long after the last command. */
const MANUAL_HOLD_MS = 2000;

/**
 * A robot that lives in the page and speaks the Foxglove WebSocket protocol without a network. It
 * works at 0.5 m/s, and drives as `/cmd_vel` says while someone drives it by hand.
 */
export function connectToRobot({ onOpen, onMessage, onClose }: Callbacks): Connection {
  /** Channel by subscription. */
  const subscriptions = new Map<number, number>();
  const commandChannels = new Set<number>();
  let command = { speed: 0, time: -Infinity };
  let timer: ReturnType<typeof setInterval> | undefined;
  let isOpen = true;

  const sendStatus = () => {
    const isManual = performance.now() - command.time < MANUAL_HOLD_MS;
    const values = [isManual ? "MANUAL" : "WORKING", isManual ? command.speed : 0.5];
    for (const [subscription, channel] of subscriptions) {
      const payload = new TextEncoder().encode(JSON.stringify({ data: values[channel - 1] }));
      const frame = new Uint8Array(13 + payload.length);
      const view = new DataView(frame.buffer);
      view.setUint8(0, MESSAGE_DATA);
      view.setUint32(1, subscription, true);
      view.setBigUint64(5, BigInt(Date.now()) * 1_000_000n, true);
      frame.set(payload, 13);
      onMessage(frame.buffer);
    }
  };

  // Like a real connection, it opens after the caller has it
  queueMicrotask(() => {
    if (!isOpen) {
      return;
    }
    onOpen("foxglove.sdk.v1");
    onMessage(
      JSON.stringify({
        op: "serverInfo",
        name: "Robot in the page",
        sessionId: "robot",
        capabilities: ["clientPublish"],
        supportedEncodings: ["json"],
        metadata: { ROS_DISTRO: "jazzy" },
      }),
    );
    onMessage(
      JSON.stringify({
        op: "advertise",
        channels: CHANNELS.map(({ id, topic, property, type }) => ({
          id,
          topic,
          encoding: "json",
          schemaName: `robot${topic}`,
          schemaEncoding: "jsonschema",
          schema: JSON.stringify({ type: "object", properties: { [property]: { type } } }),
        })),
      }),
    );
    timer = setInterval(sendStatus, 100);
  });

  return {
    send: (data) => {
      if (typeof data === "string") {
        const message = JSON.parse(data) as ClientMessage;
        if (message.op === "subscribe") {
          for (const { id, channelId } of message.subscriptions) {
            subscriptions.set(id, channelId);
          }
        } else if (message.op === "unsubscribe") {
          for (const id of message.subscriptionIds) {
            subscriptions.delete(id);
          }
        } else if (message.op === "advertise") {
          for (const { id, topic } of message.channels) {
            if (topic === "/cmd_vel") {
              commandChannels.add(id);
            }
          }
        }
        return;
      }
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      const channel = new DataView(bytes.buffer, bytes.byteOffset).getUint32(1, true);
      if (bytes[0] === MESSAGE_DATA && commandChannels.has(channel)) {
        const twist = JSON.parse(new TextDecoder().decode(bytes.subarray(5))) as {
          linear: { x: number };
        };
        command = { speed: twist.linear.x, time: performance.now() };
      }
    },
    close: () => {
      if (isOpen) {
        isOpen = false;
        clearInterval(timer);
        onClose({ code: 1000, reason: "", wasClean: true });
      }
    },
  };
}
