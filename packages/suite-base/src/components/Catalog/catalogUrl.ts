// SPDX-License-Identifier: MPL-2.0

import { compare, fromRFC3339String } from "@foxglove/rostime";
import * as _ from "lodash-es";

import { proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

import type { PreviewFrame } from "./preview";
import {
  CatalogEvent,
  CatalogMoment,
  CatalogMoments,
  CatalogRecording,
  CatalogTopic,
  CatalogTrack,
} from "./types";

/**
 * A served catalog (schema v1): JSON that lists recordings to open from URLs. Relative URLs are
 * resolved against the catalog's own URL, so a catalog and its files can move together.
 *
 * ```jsonc
 * {
 *   "version": 1,
 *   "name": "Sample data",
 *   "recordings": [{
 *     "id": "droid",                                      // required, unique
 *     "name": "DROID",
 *     "source": { "type": "remote-file", "url": "droid-v1.mcap" }, // or "foxglove-websocket"
 *     // In several MCAP files, which open as one, the first of them again as "url":
 *     // { "type": "remote-file", "url": "droid_0.mcap", "urls": ["droid_0.mcap", "droid_1.mcap"] }
 *     "start": "2026-10-01T10:00:00.587056791Z",          // RFC 3339
 *     "end": "2026-10-01T10:12:00Z",
 *     "size": 993703, "messages": 1828,
 *     "topics": [{ "name": "/camera/wrist", "schema": "foxglove.CompressedVideo", "messages": 166 }],
 *     "thumbnail": "droid.jpg",                           // image URL
 *     "layout": "droid-layout.json",                      // applied when the recording opens
 *     "device": "Robot 1", "dataset": "Outdoor trials",
 *     "session": "Morning run", "episode": "Approach",
 *     "events": [{ "name": "Reached waypoint", "start": "2026-10-01T10:01:00Z" }],
 *     "tracks": [{ "topic": "/gps/fix", "points": [[11.57602, 48.13743]] }], // [lon, lat], for the map
 *     "previews": [{                                       // clips, the first one plays in the list
 *       "topic": "/camera/front",
 *       "frames": [{ "offset": 0, "url": "previews/droid/000.jpg" }] // seconds since start
 *     }, {                                                  // or shorter, for large catalogs:
 *       "topic": "/camera/rear",
 *       "offsets": [0, 2, 4],                               // seconds since start, per frame
 *       "url": "previews/droid/rear/{index}.jpg"            // {index} counts frames from 0
 *     }],
 *     "description": "DROID, Alexander Khazatsky et al. · CC BY 4.0"
 *   }],
 *   "search": { "url": "search" },                         // finds moments, see `parseMoments`
 *
 *   // For large catalogs, which would take too long to load with everything in them:
 *   "topicSets": [[{ "name": "/imu", "schema": "sensor_msgs/Imu" }]],
 *   // A recording can have "topicSet": 0 instead of "topics", and "details": "details/droid.json",
 *   // a JSON object with the fields left out of the list ("topics", "tracks", "previews",
 *   // "events"), loaded when the recording is on screen. Its URLs are relative to the catalog too.
 *   // Search, the map and the Events tab only know the list: it needs at least a short track, and
 *   // all events.
 *
 *   "indexing": { "done": 10, "total": 12 }                // until complete; it is loaded again
 * }
 * ```
 */
export type ServedCatalog = {
  name?: string;
  recordings: CatalogRecording[];
  searchUrl?: string;
  /** Set while the server still indexes, so the recordings are not complete yet. */
  progress?: { done: number; total: number };
  /** What the catalog says about each of the recordings, to tell whether it changed. */
  entries: Record<string, unknown>[];
};

const SOURCE_TYPES = new Set(["remote-file", "foxglove-websocket"]);

/** A catalog that doesn't follow the schema; `key` is its message in the "catalog" namespace. */
export class CatalogError extends Error {
  public constructor(
    message: string,
    public readonly key:
      | "catalogNotV1"
      | "catalogNeedsId"
      | "catalogNeedsSource"
      | "catalogBadUrl"
      | "catalogHttpError",
    public readonly params: Record<string, string | number> = {},
  ) {
    super(message);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != undefined && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function parseTopics(value: unknown): CatalogTopic[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.flatMap((topic): CatalogTopic[] => {
    if (!isRecord(topic) || typeof topic.name !== "string") {
      return [];
    }
    return [
      {
        name: topic.name,
        schema: typeof topic.schema === "string" ? topic.schema : "",
        messages: optionalNumber(topic.messages),
      },
    ];
  });
}

function parseEvents(value: unknown): CatalogEvent[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.flatMap((event): CatalogEvent[] => {
    if (!isRecord(event) || typeof event.start !== "string") {
      return [];
    }
    const name = optionalString(event.name);
    const start = fromRFC3339String(event.start);
    const end = typeof event.end === "string" ? fromRFC3339String(event.end) : undefined;
    return name && start
      ? [{ name, start, end: end && compare(end, start) >= 0 ? end : undefined }]
      : [];
  });
}

function parsePoint(value: unknown): [number, number] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const [lon, lat] = value as unknown[];
  return typeof lon === "number" &&
    typeof lat === "number" &&
    Math.abs(lon) <= 180 &&
    Math.abs(lat) <= 90
    ? [lon, lat]
    : undefined;
}

function parseTracks(value: unknown): CatalogTrack[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.flatMap((track): CatalogTrack[] => {
    if (!isRecord(track) || typeof track.topic !== "string" || !Array.isArray(track.points)) {
      return [];
    }
    const points = track.points.flatMap((point): [number, number][] => {
      const parsed = parsePoint(point);
      return parsed ? [parsed] : [];
    });
    return points.length > 0 ? [{ topic: track.topic, points }] : [];
  });
}

/** Frames listed as offsets and a URL template. A large catalog has far too many to list upfront. */
function parseFrameTemplate(
  offsets: readonly unknown[],
  template: unknown,
  resolve: Resolve,
): (() => PreviewFrame[]) | undefined {
  if (
    typeof template !== "string" ||
    !template.includes("{index}") ||
    !offsets.some((offset) => optionalNumber(offset) != undefined)
  ) {
    return undefined;
  }
  const urlOf = (index: number) => resolve(template.replaceAll("{index}", String(index)))!;
  urlOf(0); // an invalid URL fails here, like the catalog's others, and not when the clip is shown
  return () =>
    offsets.flatMap((offset, index): PreviewFrame[] => {
      const offsetSec = optionalNumber(offset);
      return offsetSec != undefined ? [{ offsetSec, url: urlOf(index) }] : [];
    });
}

/** Preview clips per topic, in the catalog's order, with frame URLs resolved by `resolve`. */
function parsePreviews(value: unknown, resolve: Resolve): CatalogRecording["previews"] {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const previews: Record<string, () => PreviewFrame[]> = {};
  for (const preview of value) {
    if (!isRecord(preview) || typeof preview.topic !== "string") {
      continue;
    }
    if (Array.isArray(preview.offsets)) {
      const readFrames = parseFrameTemplate(preview.offsets, preview.url, resolve);
      if (readFrames) {
        previews[preview.topic] = readFrames;
      }
      continue;
    }
    if (!Array.isArray(preview.frames)) {
      continue;
    }
    const frames = preview.frames.flatMap((frame): PreviewFrame[] => {
      const url = isRecord(frame) ? resolve(frame.url) : undefined;
      const offsetSec = isRecord(frame) ? optionalNumber(frame.offset) : undefined;
      return url != undefined && offsetSec != undefined ? [{ offsetSec, url }] : [];
    });
    if (frames.length > 0) {
      previews[preview.topic] = () => frames;
    }
  }
  return Object.keys(previews).length > 0 ? previews : undefined;
}

function firstFrame(previews: CatalogRecording["previews"]): string | undefined {
  return Object.values(previews ?? {})[0]?.()[0]?.url;
}

/** The URL's last path segment, decoded when it is valid UTF-8. */
function fileName(url: string): string {
  const name = new URL(url).pathname.split("/").pop()!;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

function parseProgress(value: unknown): ServedCatalog["progress"] {
  const done = isRecord(value) ? optionalNumber(value.done) : undefined;
  const total = isRecord(value) ? optionalNumber(value.total) : undefined;
  return done != undefined && total != undefined && done < total ? { done, total } : undefined;
}

type Resolve = (url: unknown) => string | undefined;

/** The fields that can be in the list or in the details of a recording. */
function parseSummary(entry: Record<string, unknown>, resolve: Resolve) {
  const previews = parsePreviews(entry.previews, resolve);
  return {
    topics: parseTopics(entry.topics),
    tracks: parseTracks(entry.tracks),
    events: parseEvents(entry.events),
    previews,
    previewTopics: previews && Object.keys(previews),
  };
}

function detailsLoader(
  recording: CatalogRecording,
  detailsUrl: string,
  resolve: Resolve,
): () => Promise<CatalogRecording> {
  let details: Promise<CatalogRecording> | undefined;
  const load = async () => {
    const response = await proxiedFetch(detailsUrl);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const json: unknown = await response.json();
    return isRecord(json)
      ? { ...recording, ..._.omitBy(parseSummary(json, resolve), _.isUndefined) }
      : recording;
  };
  return async () => {
    details ??= load();
    try {
      return await details;
    } catch (err) {
      details = undefined; // tried again the next time it is on screen
      throw err;
    }
  };
}

/** Parse a catalog fetched from `catalogUrl`. Throws when it is not a v1 catalog. */
export function parseCatalog(json: unknown, catalogUrl: string): ServedCatalog {
  if (!isRecord(json) || json.version !== 1 || !Array.isArray(json.recordings)) {
    throw new CatalogError(
      "Not a catalog: expected version 1 and a recordings list",
      "catalogNotV1",
    );
  }
  const resolve = (url: unknown) => {
    if (typeof url !== "string" || url === "") {
      return undefined;
    }
    try {
      return new URL(url, catalogUrl).href;
    } catch {
      throw new CatalogError(`Invalid URL "${url}"`, "catalogBadUrl", { url });
    }
  };
  const topicSets = Array.isArray(json.topicSets) ? json.topicSets.map(parseTopics) : [];
  const ids = new Set<string>();
  const entries: Record<string, unknown>[] = [];
  const recordings = json.recordings.map((entry: unknown, index): CatalogRecording => {
    if (!isRecord(entry) || typeof entry.id !== "string" || entry.id === "" || ids.has(entry.id)) {
      throw new CatalogError(`Recording ${index + 1} needs a unique id`, "catalogNeedsId", {
        number: index + 1,
      });
    }
    ids.add(entry.id);
    entries.push(entry);
    const source = entry.source;
    const url = isRecord(source) ? resolve(source.url) : undefined;
    const urls =
      isRecord(source) && source.urls != undefined
        ? Array.isArray(source.urls)
          ? source.urls.map(resolve)
          : []
        : undefined;
    if (
      !isRecord(source) ||
      !SOURCE_TYPES.has(source.type as string) ||
      url == undefined ||
      // Clients that don't know `urls` open `url`, so that is the first of them
      (urls && (urls[0] !== url || urls.includes(undefined)))
    ) {
      throw new CatalogError(
        `Recording "${entry.id}" needs a remote-file or foxglove-websocket source`,
        "catalogNeedsSource",
        { id: entry.id },
      );
    }
    const summary = parseSummary(entry, resolve);
    const recording: CatalogRecording = {
      ...summary,
      id: entry.id,
      name: optionalString(entry.name) ?? fileName(url),
      source:
        source.type === "remote-file" && urls && urls.length > 1
          ? { type: "remote-file", url, urls: urls as string[] }
          : { type: source.type as "remote-file" | "foxglove-websocket", url },
      start: typeof entry.start === "string" ? fromRFC3339String(entry.start) : undefined,
      end: typeof entry.end === "string" ? fromRFC3339String(entry.end) : undefined,
      size: optionalNumber(entry.size),
      messages: optionalNumber(entry.messages),
      topics: summary.topics ?? topicSets[optionalNumber(entry.topicSet) ?? -1],
      // Without a thumbnail, a frame from the first clip stands in
      thumbnail: resolve(entry.thumbnail) ?? firstFrame(summary.previews),
      layoutUrl: resolve(entry.layout),
      description: optionalString(entry.description),
      machine: optionalString(entry.device),
      dataset: optionalString(entry.dataset),
      session: optionalString(entry.session),
      episode: optionalString(entry.episode),
    };
    const detailsUrl = resolve(entry.details);
    if (detailsUrl != undefined) {
      recording.loadDetails = detailsLoader(recording, detailsUrl, resolve);
    }
    return recording;
  });
  return {
    name: optionalString(json.name),
    recordings,
    entries,
    progress: parseProgress(json.indexing),
    searchUrl: isRecord(json.search) ? resolve(json.search.url) : undefined,
  };
}

/**
 * Parse the answer of a catalog's search, fetched from `searchUrl`. Relative image URLs are resolved
 * against that. The request is `?q=<text>`, or a POST with `{"q": "<text>", "recordings": ["<id>"]}`
 * to search only in those. `topic`, `image`, `searched` and `total` may be missing.
 *
 * ```jsonc
 * {
 *   "hits": [{                                            // the best first
 *     "recording": "droid",                               // its id in the catalog
 *     "topic": "/camera/front",
 *     "time": "2026-10-01T10:00:02Z",
 *     "image": "frames/droid?topic=%2Fcamera%2Ffront&time=1790848802000000000"
 *   }],
 *   "searched": 8, "total": 10                            // recordings, while some aren't indexed
 * }
 * ```
 */
export function parseMoments(json: unknown, searchUrl: string): CatalogMoments {
  if (!isRecord(json) || !Array.isArray(json.hits)) {
    throw new Error("Expected a list of hits");
  }
  const moments = json.hits.flatMap((hit: unknown): CatalogMoment[] => {
    if (!isRecord(hit)) {
      return [];
    }
    const recordingId = optionalString(hit.recording);
    const image = optionalString(hit.image);
    const time = typeof hit.time === "string" ? fromRFC3339String(hit.time) : undefined;
    return recordingId != undefined && time
      ? [
          {
            recordingId,
            topic: optionalString(hit.topic) ?? "",
            time,
            image: image != undefined ? URL.parse(image, searchUrl)?.href : undefined,
          },
        ]
      : [];
  });
  return {
    moments,
    searched: optionalNumber(json.searched),
    total: optionalNumber(json.total),
  };
}
