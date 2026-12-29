// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { toSec } from "@foxglove/rostime";
import type { Feature, GeoJSON } from "geojson";

import { filterMap } from "@digitalis/den/collection";
import { MessageEvent } from "@digitalis/suite";
import {
  ODOMETRY_DATATYPES as FOXGLOVE_ODOMETRY_DATATYPES,
  POSES_IN_FRAME_DATATYPES,
} from "@digitalis/suite-base/panels/ThreeDeeRender/foxglove";
import {
  LOCATION_SCHEMAS,
  NAV_PATH_DATATYPES,
  ODOMETRY_DATATYPES as ROS_ODOMETRY_DATATYPES,
} from "@digitalis/suite-base/panels/ThreeDeeRender/ros";
import { FoxgloveMessages } from "@digitalis/suite-base/types/FoxgloveMessages";
import { addFoxgloveSchema } from "@digitalis/suite-base/util/foxgloveSchemas";
import { stampToTime } from "@digitalis/suite-base/util/time";

import { MapPanelMessage, NavSatFixMsg, NavSatFixStatus } from "./types";

export type GeoJsonMessage = MessageEvent<FoxgloveMessages["foxglove.GeoJSON"]>;

/**
 * @returns true unless the message reports that there is no fix
 */
export function hasFix(ev: MessageEvent<NavSatFixMsg>): boolean {
  switch (ev.message.status?.status) {
    case NavSatFixStatus.STATUS_GBAS_FIX:
    case NavSatFixStatus.STATUS_SBAS_FIX:
    case NavSatFixStatus.STATUS_FIX:
    case NavSatFixStatus.STATUS_UNKNOWN: // Jazzy+ default; don't paint unset statuses as "no fix".
    case undefined: // LocationFix has no status; don't paint every LocationFix as "no fix".
      return true;
    case NavSatFixStatus.STATUS_NO_FIX:
    default:
      return false;
  }
}

/** Fix status for display; "unknown" when the message has no status or reports it as unknown. */
export function fixLabel(ev: MessageEvent<NavSatFixMsg>): string {
  const status = ev.message.status?.status;
  if (status == undefined || status === NavSatFixStatus.STATUS_UNKNOWN) {
    return "unknown";
  }
  return hasFix(ev) ? "fix" : "no fix";
}

export function isGeoJSONMessage(msgEvent: MessageEvent): msgEvent is GeoJsonMessage {
  return isGeoJSONSchema(msgEvent.schemaName);
}

/**
 * Verify that the message is either a GeoJSON message or a NavSatFix message with
 * finite latitude and longitude so we can actually display it. MapLibre throws on latitudes beyond
 * the poles; the "latitude" of odometry is in meters until it is placed (see readPositions).
 */
export function isValidMapMessage(msgEvent: MessageEvent): msgEvent is MapPanelMessage {
  if (isGeoJSONMessage(msgEvent)) {
    return true;
  }

  const message = msgEvent.message as Partial<NavSatFixMsg>;
  return (
    message.latitude != undefined &&
    isFinite(message.latitude) &&
    message.longitude != undefined &&
    isFinite(message.longitude) &&
    (isFramedSchema(msgEvent.schemaName) || Math.abs(message.latitude) <= 90)
  );
}

const LOCATION_FIXES_SCHEMAS = addFoxgloveSchema(new Set<string>(), "foxglove.LocationFixes");

/**
 * Splits each `foxglove.LocationFixes` message into one message per fix, so the panel handles them
 * like `foxglove.LocationFix` messages on the same topic. Other messages pass through.
 */
export function expandLocationFixes(events: readonly MessageEvent[]): readonly MessageEvent[] {
  if (!events.some((event) => LOCATION_FIXES_SCHEMAS.has(event.schemaName))) {
    return events;
  }
  return events.flatMap((event) => {
    if (!LOCATION_FIXES_SCHEMAS.has(event.schemaName)) {
      return [event];
    }
    const fixes = (event.message as { fixes?: unknown[] }).fixes ?? [];
    return fixes.map((fix) => ({ ...event, schemaName: "foxglove.LocationFix", message: fix }));
  });
}

const GEOJSON_SCHEMAS: ReadonlySet<string> = new Set([
  "foxglove_msgs/GeoJSON",
  "foxglove_msgs/msg/GeoJSON",
  "foxglove::GeoJSON",
  "foxglove.GeoJSON",
]);

/** What a position is, for popups: a GPS fix's status, or that it was placed. */
export function positionLabel(ev: MessageEvent<NavSatFixMsg>): string {
  return isFramedSchema(ev.schemaName) ? "placed by GPS" : fixLabel(ev);
}

/** Positions in one of the robot's frames, over time: drawn like a GPS track once placed by GPS. */
const ODOMETRY_SCHEMAS: ReadonlySet<string> = new Set([
  ...ROS_ODOMETRY_DATATYPES,
  ...FOXGLOVE_ODOMETRY_DATATYPES,
]);

/** Whole paths in one of the robot's frames: each message replaces the one before. */
const PATH_SCHEMAS: ReadonlySet<string> = new Set([
  ...NAV_PATH_DATATYPES,
  ...POSES_IN_FRAME_DATATYPES,
]);

/** Places on the Earth, which the Map panel shows by itself. Odometry and paths start hidden. */
export const PLACE_SCHEMAS: ReadonlySet<string> = new Set([
  ...LOCATION_SCHEMAS,
  ...LOCATION_FIXES_SCHEMAS,
  ...GEOJSON_SCHEMAS,
]);

/** Schemas the Map panel reads. */
export const MAP_SCHEMAS: ReadonlySet<string> = new Set([
  ...PLACE_SCHEMAS,
  ...ODOMETRY_SCHEMAS,
  ...PATH_SCHEMAS,
]);

export function isSupportedSchema(schemaName: string): boolean {
  return MAP_SCHEMAS.has(schemaName);
}

export function isGeoJSONSchema(schemaName: string): boolean {
  return GEOJSON_SCHEMAS.has(schemaName);
}

export function isPathSchema(schemaName: string): boolean {
  return PATH_SCHEMAS.has(schemaName);
}

/** Schemas in the robot's own frames, which only transforms and GPS fixes tie to the Earth. */
export function isFramedSchema(schemaName: string): boolean {
  return ODOMETRY_SCHEMAS.has(schemaName) || PATH_SCHEMAS.has(schemaName);
}

/** Schemas with one position per message, which make a track. */
export function isPositionSchema(schemaName: string): boolean {
  return isSupportedSchema(schemaName) && !isGeoJSONSchema(schemaName) && !isPathSchema(schemaName);
}

/** Schemas with GPS fixes. */
export function isFixSchema(schemaName: string): boolean {
  return isPositionSchema(schemaName) && !isFramedSchema(schemaName);
}

type FramedPoint = { x: number; y: number; z: number };

type FramedMessage = {
  header?: { frame_id?: string; stamp?: unknown };
  frame_id?: string;
  timestamp?: unknown;
  /** Odometry */
  pose?: { position?: FramedPoint; pose?: { position?: FramedPoint } };
  /** Path and PosesInFrame */
  poses?: ({ position?: FramedPoint; pose?: { position?: FramedPoint } } | null)[];
};

/** tf2 ignores a leading slash (ROS 1 style frame ids). */
export function normalizeFrameId(id: string): string {
  return id.startsWith("/") ? id.slice(1) : id;
}

function frameIdOf(message: FramedMessage): string {
  return normalizeFrameId(message.frame_id ?? message.header?.frame_id ?? "");
}

/** The time a message's data is from; when it was received if it doesn't tell. */
export function stampSecOf(event: MessageEvent): number {
  const { header, timestamp } = event.message as FramedMessage;
  const stamp = stampToTime(timestamp ?? header?.stamp);
  const sec = stamp ? toSec(stamp) : 0;
  return sec > 0 ? sec : toSec(event.receiveTime);
}

/**
 * Odometry as fixes whose longitude and latitude are the x and y in meters in their `frame_id`, so
 * it is read and kept like a GPS track. `placeTrack` turns them into places on the Earth. Other
 * messages pass through.
 */
export function readPositions(events: readonly MessageEvent[]): readonly MessageEvent[] {
  const expanded = expandLocationFixes(events);
  if (!expanded.some((event) => ODOMETRY_SCHEMAS.has(event.schemaName))) {
    return expanded;
  }
  return expanded.map((event) => {
    if (!ODOMETRY_SCHEMAS.has(event.schemaName)) {
      return event;
    }
    const message = event.message as FramedMessage;
    const position = message.pose?.pose?.position ?? message.pose?.position;
    return {
      topic: event.topic,
      schemaName: event.schemaName,
      receiveTime: event.receiveTime,
      sizeInBytes: event.sizeInBytes,
      message: {
        longitude: position?.x,
        latitude: position?.y,
        frame_id: frameIdOf(message),
      },
    };
  });
}

/** The points of a path message, and the frame and time they are for. */
export function readPath(event: MessageEvent): {
  frameId: string;
  timeSec: number;
  points: FramedPoint[];
} {
  const message = event.message as FramedMessage;
  return {
    frameId: frameIdOf(message),
    timeSec: stampSecOf(event),
    points: filterMap(message.poses ?? [], (pose) => {
      const point = pose?.pose?.position ?? pose?.position;
      return point && isFinite(point.x) && isFinite(point.y) && isFinite(point.z)
        ? point
        : undefined;
    }),
  };
}

/**
 * Leaflet-style path options that publishers put in the nonstandard `properties.style` of a
 * feature (kept for compatibility with existing GeoJSON publishers).
 */
export type GeoJsonStyle = {
  color?: string;
  weight?: number;
  opacity?: number | string;
  fillColor?: string;
  fillOpacity?: number | string;
  radius?: number;
};

type StyledFeature = { feature: Feature; style: GeoJsonStyle };

/** The features of any GeoJSON object, extracting the nonstandard `style` property. */
export function featuresOf(object: GeoJSON): StyledFeature[] {
  switch (object.type) {
    case "Feature":
      return [{ feature: object, style: (object.properties?.style ?? {}) as GeoJsonStyle }];
    case "FeatureCollection":
      return filterMap((object as { features?: (Feature | null)[] }).features ?? [], (feature) =>
        feature ? { feature, style: (feature.properties?.style ?? {}) as GeoJsonStyle } : undefined,
      );
    default:
      return [{ feature: { type: "Feature", geometry: object, properties: {} }, style: {} }];
  }
}

/** Parse a GeoJSON string into flat features, extracting the nonstandard `style` property. */
export function parseGeoJSON(json: string): StyledFeature[] {
  try {
    const parsed = JSON.parse(json) as GeoJSON | GeoJSON[] | null;
    const objects = parsed ? (Array.isArray(parsed) ? parsed : [parsed]) : [];
    return objects.flatMap(featuresOf);
  } catch (error) {
    console.error(error);
    return [];
  }
}
