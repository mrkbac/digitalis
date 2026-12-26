// SPDX-License-Identifier: MPL-2.0

import type { MessagePathStructureItem } from "./types";

/** What `messageDelay` reads of a message, so only these fields have to be loaded. */
export const STAMP_FIELDS: readonly string[] = ["header", "timestamp", "sec", "nsec", "nanosec"];

type Stamp = { sec: number; nsec: number };

const TWENTY_YEARS_SEC = 20 * 365 * 24 * 60 * 60;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function toStamp(value: unknown): Stamp | undefined {
  if (value == undefined || typeof value !== "object") {
    return undefined;
  }
  // ROS 2 decoders name the nanoseconds `nanosec`
  const { sec, nsec, nanosec } = value as { sec?: unknown; nsec?: unknown; nanosec?: unknown };
  const ns = nsec ?? nanosec;
  return isFiniteNumber(sec) && isFiniteNumber(ns) ? { sec, nsec: ns } : undefined;
}

/** The stamp of a message: its `header.stamp`, else its `timestamp` (Foxglove schemas). */
function messageStamp(message: unknown): Stamp | undefined {
  if (message == undefined || typeof message !== "object") {
    return undefined;
  }
  const { header, timestamp } = message as { header?: { stamp?: unknown }; timestamp?: unknown };
  return toStamp(header?.stamp) ?? toStamp(timestamp);
}

export type MessageDelay =
  /** The stamp is missing or was never set (zero) */
  | { kind: "unstamped" }
  /** One is wall-clock time and the other counts from a start, e.g. simulation time */
  | { kind: "otherClock" }
  /** Seconds from the stamp to the receive time; negative when the stamp is ahead */
  | { kind: "delay"; seconds: number };

/** How long after its own stamp a message was received. `value` is the message or a stamp. */
export function messageDelay(value: unknown, receiveTime: Readonly<Stamp>): MessageDelay {
  const stamp = toStamp(value) ?? messageStamp(value);
  if (!stamp || (stamp.sec === 0 && stamp.nsec === 0)) {
    return { kind: "unstamped" };
  }
  if (stamp.sec > TWENTY_YEARS_SEC !== receiveTime.sec > TWENTY_YEARS_SEC) {
    return { kind: "otherClock" };
  }
  return {
    kind: "delay",
    seconds: receiveTime.sec - stamp.sec + (receiveTime.nsec - stamp.nsec) / 1e9,
  };
}

function isStampStructure(item: MessagePathStructureItem | undefined): boolean {
  return (
    item?.structureType === "message" &&
    !/duration$/i.test(item.datatype) &&
    item.nextByName.sec != undefined &&
    (item.nextByName.nsec ?? item.nextByName.nanosec) != undefined
  );
}

/** Whether `messageDelay` can read a stamp from a value of this structure */
export function hasStampStructure(item: MessagePathStructureItem): boolean {
  if (item.structureType !== "message") {
    return false;
  }
  const { header, timestamp } = item.nextByName;
  return (
    isStampStructure(item) ||
    (header?.structureType === "message" && isStampStructure(header.nextByName.stamp)) ||
    isStampStructure(timestamp)
  );
}
