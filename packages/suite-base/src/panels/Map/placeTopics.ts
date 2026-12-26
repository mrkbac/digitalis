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

/**
 * Puts the topics in the robot's own frames on the Earth, next to the ones that are there already.
 * What can't be placed is left out, with the reason in `placements`. `cache` keeps each placed
 * track until its fixes or its link change.
 */
export function placeTopics({
  enabledTopics,
  stores,
  currentNav,
  currentPaths,
  linker,
  cache,
}: {
  enabledTopics: readonly { name: string; schemaName: string }[];
  stores: ReadonlyMap<string, TrackStore>;
  currentNav: ReadonlyMap<string, NavMessage[]>;
  currentPaths: ReadonlyMap<string, MessageEvent>;
  linker: GpsLinker | undefined;
  cache: Map<string, PlacedTrack>;
}): {
  stores: ReadonlyMap<string, TrackStore>;
  nav: ReadonlyMap<string, NavMessage[]>;
  paths: readonly GeoJsonMessage[];
  placements: ReadonlyMap<string, Placement>;
} {
  const framed = enabledTopics.filter((topic) => isFramedSchema(topic.schemaName));
  if (framed.length === 0) {
    cache.clear();
    // A new map, as the stores are filled in place and memos would miss their new fixes
    return { stores: new Map(stores), nav: currentNav, paths: [], placements: new Map() };
  }
  const placedStores = new Map(stores);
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
    placedStores.delete(name);
    placedNav.delete(name);
    const raw = stores.get(name);
    const nav = currentNav.get(name);
    const frameId = nav?.at(-1)?.message.frame_id ?? raw?.frameId;
    if (!linker || frameId == undefined) {
      return undefined;
    }
    const link = linker.linkOf(frameId);
    if ("problem" in link) {
      placements.set(name, link);
      return undefined;
    }
    placements.set(name, { mismatch: link.mismatch });
    if (raw) {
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
      placedStores.set(name, track.store);
    }
    if (nav) {
      placedNav.set(
        name,
        nav.map((event) => placeFix(event, link)),
      );
    }
    return undefined;
  });
  return { stores: placedStores, nav: placedNav, paths, placements };
}
