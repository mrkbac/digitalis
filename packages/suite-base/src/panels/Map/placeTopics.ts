// SPDX-License-Identifier: MPL-2.0

import type { Feature } from "geojson";

import { filterMap } from "@digitalis/den/collection";
import { MessageEvent } from "@digitalis/suite";

import type { Placement } from "./config";
import type { NavMessage } from "./features";
import { type GpsLink, type GpsLinker, placeFix, placeTrack } from "./gpsLink";
import { type GeoJsonMessage, isFramedSchema, isPathSchema, readPath } from "./support";
import type { TrackStore } from "./track";

/** A placed track, and what it was made from. */
export type PlacedTrack = {
  raw: TrackStore;
  version: number;
  length: number;
  tailReplacements: number;
  link: GpsLink;
  store: TrackStore;
};

type MapTopic = { name: string; schemaName: string };

/**
 * Puts the tracks in the robot's own frames on the Earth, next to the ones that are there already,
 * and leaves out what can't be placed. `cache` keeps each placed track until its fixes or its link
 * change, or it isn't shown any more. The map is always a new one, as the stores are filled in place and memos would miss it.
 */
export function placeTracks({
  enabledTopics,
  stores,
  linker,
  cache,
}: {
  enabledTopics: readonly MapTopic[];
  stores: ReadonlyMap<string, TrackStore>;
  linker: GpsLinker | undefined;
  cache: Map<string, PlacedTrack>;
}): ReadonlyMap<string, TrackStore> {
  const placed = new Map(stores);
  for (const { name, schemaName } of enabledTopics) {
    const raw = stores.get(name);
    if (!raw || !isFramedSchema(schemaName)) {
      continue;
    }
    placed.delete(name);
    const link = linker?.linkOf(raw.frameId);
    if (!link || "problem" in link || raw.hasSeveralFrames) {
      continue;
    }
    let track = cache.get(name);
    if (
      track?.raw !== raw ||
      track.link !== link ||
      track.version !== raw.version ||
      track.length !== raw.length ||
      track.tailReplacements !== raw.tailReplacements
    ) {
      const { version, length, tailReplacements } = raw;
      track = { raw, link, version, length, tailReplacements, store: placeTrack(raw, link) };
      cache.set(name, track);
    }
    placed.set(name, track.store);
  }
  for (const [name, { store }] of cache) {
    if (placed.get(name) !== store) {
      cache.delete(name);
    }
  }
  return placed;
}

/**
 * Puts the current positions and paths in the robot's own frames on the Earth, next to the ones
 * that are there already. What can't be placed is left out, with the reason in `placements`.
 */
export function placeCurrent({
  enabledTopics,
  stores,
  currentNav,
  currentPaths,
  linker,
}: {
  enabledTopics: readonly MapTopic[];
  /** Tracks as recorded, for the frame of a topic without a current position. */
  stores: ReadonlyMap<string, TrackStore>;
  currentNav: ReadonlyMap<string, NavMessage[]>;
  currentPaths: ReadonlyMap<string, MessageEvent>;
  linker: GpsLinker | undefined;
}): {
  nav: ReadonlyMap<string, NavMessage[]>;
  paths: readonly GeoJsonMessage[];
  placements: ReadonlyMap<string, Placement>;
} {
  const framed = enabledTopics.filter((topic) => isFramedSchema(topic.schemaName));
  if (framed.length === 0) {
    return { nav: currentNav, paths: [], placements: new Map() };
  }
  const placedNav = new Map(currentNav);
  const placements = new Map<string, Placement>();

  const placePath = (topic: string): GeoJsonMessage | undefined => {
    const event = currentPaths.get(topic);
    if (!linker || !event) {
      return undefined;
    }
    const { frameId, timeSec, points } = readPath(event);
    const result = linker.place(frameId, timeSec, points);
    if ("problem" in result) {
      placements.set(topic, result);
      return undefined;
    }
    const { link, places } = result;
    placements.set(topic, { mismatch: link.mismatch });
    // A path without a line is a plan that was given up: nothing to draw
    const features: Feature[] =
      places.length < 2
        ? []
        : [
            {
              type: "Feature",
              geometry: { type: "LineString", coordinates: places },
              properties: {},
            },
          ];
    return {
      topic,
      schemaName: "foxglove.GeoJSON",
      receiveTime: event.receiveTime,
      sizeInBytes: event.sizeInBytes,
      message: { geojson: JSON.stringify({ type: "FeatureCollection", features })! },
    };
  };

  const paths = filterMap(framed, ({ name, schemaName }) => {
    placements.set(name, {});
    if (isPathSchema(schemaName)) {
      return placePath(name);
    }
    placedNav.delete(name);
    const nav = currentNav.get(name);
    const store = stores.get(name);
    const frameIds = new Set(nav?.map((event) => event.message.frame_id ?? ""));
    if (store && store.length > 0) {
      frameIds.add(store.frameId);
    }
    if (store?.hasSeveralFrames === true || frameIds.size > 1) {
      placements.set(name, { problem: "Its frame changes, so its positions don't fit together" });
      return undefined;
    }
    const [frameId] = frameIds;
    if (!linker || frameId == undefined) {
      return undefined;
    }
    const link = linker.linkOf(frameId);
    if ("problem" in link) {
      placements.set(name, link);
      return undefined;
    }
    placements.set(name, { mismatch: link.mismatch });
    if (nav) {
      placedNav.set(
        name,
        nav.map((event) => placeFix(event, link)),
      );
    }
    return undefined;
  });
  return { nav: placedNav, paths, placements };
}
