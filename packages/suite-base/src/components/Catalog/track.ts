// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import { haversineMeters } from "@digitalis/suite-base/panels/Map/geo";
import { isGeoJSONSchema, isSupportedSchema } from "@digitalis/suite-base/panels/Map/support";
import { NavSatFixMsg, NavSatFixStatus } from "@digitalis/suite-base/panels/Map/types";

import { CatalogTrack } from "./types";

/** ~1 m; finer digits only make the cache bigger. */
const DECIMALS = 5;

export function isFixSchema(name: string): boolean {
  return isSupportedSchema(name) && !isGeoJSONSchema(name);
}

function round(value: number): number {
  return Number(value.toFixed(DECIMALS));
}

export function toPoint(fix: Partial<NavSatFixMsg>): [number, number] | undefined {
  const { latitude: lat, longitude: lon } = fix;
  if (
    lat == undefined ||
    lon == undefined ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180 ||
    (lat === 0 && lon === 0) ||
    fix.status?.status === NavSatFixStatus.STATUS_NO_FIX
  ) {
    return undefined;
  }
  return [round(lon), round(lat)];
}

export type Bounds = [west: number, south: number, east: number, north: number];

export function trackBounds(points: readonly [number, number][]): Bounds | undefined {
  if (points.length === 0) {
    return undefined;
  }
  // A loop, not Math.min(...points): a long track would pass too many arguments
  const bounds: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of points) {
    bounds[0] = Math.min(bounds[0], lon);
    bounds[1] = Math.min(bounds[1], lat);
    bounds[2] = Math.max(bounds[2], lon);
    bounds[3] = Math.max(bounds[3], lat);
  }
  return bounds;
}

/**
 * How far the recording's GPS fixes spread, in meters: the diagonal of their bounds, largest over
 * its tracks. Undefined without GPS. Robust to a noisy fix standing still, unlike a path length.
 */
export function trackSpanMeters(tracks: readonly CatalogTrack[] | undefined): number | undefined {
  const spans = (tracks ?? []).flatMap((track) => {
    const bounds = trackBounds(track.points);
    return bounds ? [haversineMeters(bounds[0], bounds[1], bounds[2], bounds[3])] : [];
  });
  return spans.length > 0 ? _.max(spans) : undefined;
}

export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

/** The track for `topic`, or the first track when no topic is chosen or the recording lacks it. */
export function pickTrack(
  tracks: readonly CatalogTrack[] | undefined,
  topic: string | undefined,
): CatalogTrack | undefined {
  return tracks?.find((t) => t.topic === topic) ?? tracks?.[0];
}
