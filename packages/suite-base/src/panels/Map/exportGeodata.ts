// SPDX-License-Identifier: MPL-2.0

import { toSec } from "@foxglove/rostime";
import type { Feature, GeoJsonProperties, Geometry, Position } from "geojson";
import * as _ from "lodash-es";

import { filterMap } from "@digitalis/den/collection";
import type { MessageEvent } from "@digitalis/suite";
import { parseColor, toHex6 } from "@digitalis/suite-base/util/parseColor";
import { isAbsoluteTime } from "@digitalis/suite-base/util/time";

import type { NavMessage } from "./features";
import {
  GeoJsonMessage,
  hasFix,
  isGeoJSONMessage,
  isValidMapMessage,
  parseGeoJSON,
  readPositions,
} from "./support";
import { TrackStore } from "./track";
import type { NavSatFixMsg } from "./types";

export type GeodataFormat = "geojson" | "gpx" | "kml";

type TrackPoint = {
  /** Longitude, latitude, and altitude in meters when known */
  position: Position;
  /** ISO 8601, undefined when the recording has no absolute time */
  time: string | undefined;
};

export type ExportTrack = {
  name: string;
  color: string;
  /** A new segment starts where the receiver had no fix */
  segments: TrackPoint[][];
};

/** A feature with the name and color to show it with; `feature` is written to GeoJSON as it is. */
type ExportFeature = { name: string; description?: string; color: string; feature: Feature };

export type ExportData = { tracks: ExportTrack[]; features: ExportFeature[] };

/** About a millimeter; more digits are only noise and file size. */
const DEGREE_DIGITS = 1e8;
const ALTITUDE_DIGITS = 1e3;

/** Collects the segments of a track. */
class SegmentBuilder {
  public readonly segments: TrackPoint[][] = [];
  #segment: TrackPoint[] | undefined;

  /** The next position starts a new segment. */
  public endSegment(): void {
    this.#segment = undefined;
  }

  public add(event: MessageEvent<NavSatFixMsg>): void {
    if (!hasFix(event)) {
      this.endSegment();
      return;
    }
    if (!this.#segment) {
      this.#segment = [];
      this.segments.push(this.#segment);
    }
    const { receiveTime } = event;
    const { latitude, longitude, altitude } = event.message;
    const position = [
      Math.round(longitude * DEGREE_DIGITS) / DEGREE_DIGITS,
      Math.round(latitude * DEGREE_DIGITS) / DEGREE_DIGITS,
    ];
    if (altitude != undefined && isFinite(altitude)) {
      position.push(Math.round(altitude * ALTITUDE_DIGITS) / ALTITUDE_DIGITS);
    }
    this.#segment.push({
      position,
      time: isAbsoluteTime(receiveTime)
        ? new Date(receiveTime.sec * 1000 + receiveTime.nsec / 1e6).toISOString()
        : undefined,
    });
  }
}

/** All kept fixes of a track. Positions reported without a fix are left out. */
export function trackToExport(store: TrackStore, color: string): ExportTrack {
  const builder = new SegmentBuilder();
  const { gaps, columns } = store;
  let nextGap = 0;
  for (let i = 0; i < store.length; i++) {
    while (nextGap < gaps.length && gaps[nextGap]! <= columns.time[i]!) {
      builder.endSegment();
      nextGap++;
    }
    builder.add(store.message(i));
  }
  return { name: store.topic, color, segments: builder.segments };
}

/** The whole track from the recording, for one that is too long to be kept in full. */
export async function recordingToExport(
  batches: AsyncIterable<readonly MessageEvent[]>,
  {
    name,
    color,
    untilSec,
    place,
  }: {
    name: string;
    color: string;
    /** When the last position was received; a read that ends before (e.g. as it closed) throws. */
    untilSec: number;
    /** Puts a position in one of the robot's frames on the Earth. */
    place?: (event: NavMessage) => MessageEvent<NavSatFixMsg>;
  },
): Promise<ExportTrack> {
  const builder = new SegmentBuilder();
  let lastSec = -Infinity;
  for await (const batch of batches) {
    for (const event of readPositions(batch)) {
      if (isValidMapMessage(event) && !isGeoJSONMessage(event)) {
        builder.add(place ? place(event) : event);
      } else {
        builder.endSegment();
      }
      lastSec = toSec(event.receiveTime);
    }
  }
  if (lastSec < untilSec) {
    throw new Error(`Reading ${name} stopped early`);
  }
  return { name, color, segments: builder.segments };
}

/** Recordings can hold anything as coordinates, which the XML formats would write as it is. */
function hasOnlyNumbers(coordinates: unknown): boolean {
  return Array.isArray(coordinates)
    ? coordinates.length > 0 && coordinates.every(hasOnlyNumbers)
    : typeof coordinates === "number" && isFinite(coordinates);
}

function isWritable(geometry: Geometry): boolean {
  return geometry.type === "GeometryCollection"
    ? geometry.geometries.every(isWritable)
    : hasOnlyNumbers(geometry.coordinates);
}

export function geoJsonToExport(message: GeoJsonMessage, color: string): ExportFeature[] {
  return filterMap(parseGeoJSON(message.message.geojson), ({ feature, style }) => {
    // The specification allows features without a place
    if ((feature.geometry as Geometry | null) == undefined || !isWritable(feature.geometry)) {
      return undefined;
    }
    const name: unknown = feature.properties?.name;
    return {
      name: typeof name === "string" && name ? name : message.topic,
      color: style.color ?? color,
      feature: { ...feature, properties: { ...feature.properties, topic: message.topic } },
    };
  });
}

export function isExportEmpty({ tracks, features }: ExportData): boolean {
  return features.length === 0 && tracks.every(({ segments }) => segments.length === 0);
}

const hexColor = (color: string) => toHex6(parseColor(color));

function trackToFeature({ name, color, segments }: ExportTrack): Feature {
  // A line needs two positions, so a fix on its own between two gaps becomes one of no length
  const lines = segments.map((points) => (points.length === 1 ? [points[0]!, points[0]!] : points));
  const positions = lines.map((points) => points.map(({ position }) => position));
  const properties: GeoJsonProperties = { name, stroke: hexColor(color) };
  if (segments[0]?.[0]?.time != undefined) {
    const times = lines.map((points) => points.map(({ time }) => time));
    // The property tools use for the times of a line, as GeoJSON has no place for them
    properties.coordTimes = times.length === 1 ? times[0] : times;
  }
  return {
    type: "Feature",
    geometry:
      positions.length === 1
        ? { type: "LineString", coordinates: positions[0]! }
        : { type: "MultiLineString", coordinates: positions },
    properties,
  };
}

function toGeoJson({ tracks, features }: ExportData): string[] {
  const all = [...tracks.map(trackToFeature), ...features.map(({ feature }) => feature)];
  return [
    '{"type":"FeatureCollection","features":[\n',
    ...all.map((feature, i) => `${i > 0 ? ",\n" : ""}${JSON.stringify(feature)}`),
    "\n]}\n",
  ];
}

function escapeXml(text: string): string {
  return (
    text
      // XML allows only these characters; the others not even escaped
      .replace(/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  );
}

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8"?>\n';

/** Points and lines of a geometry. GPX has no areas, so their rings become lines. */
function pointsAndLines(geometry: Geometry): { points: Position[]; lines: Position[][] } {
  switch (geometry.type) {
    case "Point":
      return { points: [geometry.coordinates], lines: [] };
    case "MultiPoint":
      return { points: geometry.coordinates, lines: [] };
    case "LineString":
      return { points: [], lines: [geometry.coordinates] };
    case "MultiLineString":
    case "Polygon":
      return { points: [], lines: geometry.coordinates };
    case "MultiPolygon":
      return { points: [], lines: geometry.coordinates.flat() };
    case "GeometryCollection": {
      const parts = geometry.geometries.map(pointsAndLines);
      return {
        points: parts.flatMap(({ points }) => points),
        lines: parts.flatMap(({ lines }) => lines),
      };
    }
  }
}

function toGpx({ tracks, features }: ExportData): string[] {
  const point = (
    tag: "wpt" | "trkpt",
    [lon, lat, altitude]: Position,
    { time, label = "" }: { time?: string; label?: string },
  ) => {
    const ele = altitude != undefined ? `<ele>${altitude}</ele>` : "";
    const stamp = time != undefined ? `<time>${time}</time>` : "";
    return `<${tag} lat="${lat}" lon="${lon}">${ele}${stamp}${label}</${tag}>\n`;
  };
  const waypoints: string[] = [];
  const lines: string[] = [];
  const track = (label: string, segments: TrackPoint[][]) => {
    lines.push(`<trk>${label}\n`);
    for (const segment of segments) {
      lines.push("<trkseg>\n");
      // In parts: millions of points don't fit in one string
      for (const part of _.chunk(segment, 10_000)) {
        lines.push(part.map(({ position, time }) => point("trkpt", position, { time })).join(""));
      }
      lines.push("</trkseg>\n");
    }
    lines.push("</trk>\n");
  };
  for (const { name, segments } of tracks) {
    track(`<name>${escapeXml(name)}</name>`, segments);
  }
  for (const { name, description, feature } of features) {
    const label =
      `<name>${escapeXml(name)}</name>` +
      (description ? `<desc>${escapeXml(description)}</desc>` : "");
    const parts = pointsAndLines(feature.geometry);
    for (const position of parts.points) {
      waypoints.push(point("wpt", position, { label }));
    }
    if (parts.lines.length > 0) {
      track(
        label,
        parts.lines.map((line) => line.map((position) => ({ position, time: undefined }))),
      );
    }
  }
  // The GPX schema wants waypoints first
  return [
    XML_HEADER,
    '<gpx version="1.1" creator="Digitalis" xmlns="http://www.topografix.com/GPX/1/1">\n',
    ...waypoints,
    ...lines,
    "</gpx>\n",
  ];
}

/**
 * No altitude mode, so shapes lie on the ground: Google Earth takes altitudes as above sea level,
 * but GPS altitudes are above the ellipsoid, which would put tracks up to 100 m over or under it.
 */
function kmlGeometry(geometry: Geometry): string {
  const coordinates = (positions: readonly Position[]) =>
    `<coordinates>${positions.map((position) => position.slice(0, 3).join(",")).join(" ")}</coordinates>`;
  const point = (position: Position) => `<Point>${coordinates([position])}</Point>`;
  const line = (positions: Position[]) =>
    `<LineString><tessellate>1</tessellate>${coordinates(positions)}</LineString>`;
  const polygon = (rings: Position[][]) => {
    const boundaries = rings.map((ring, i) => {
      const tag = i === 0 ? "outerBoundaryIs" : "innerBoundaryIs";
      return `<${tag}><LinearRing>${coordinates(ring)}</LinearRing></${tag}>`;
    });
    return `<Polygon><tessellate>1</tessellate>${boundaries.join("")}</Polygon>`;
  };
  const multi = (parts: string[]) => `<MultiGeometry>${parts.join("")}</MultiGeometry>`;
  switch (geometry.type) {
    case "Point":
      return point(geometry.coordinates);
    case "MultiPoint":
      return multi(geometry.coordinates.map(point));
    case "LineString":
      return line(geometry.coordinates);
    case "MultiLineString":
      return multi(geometry.coordinates.map(line));
    case "Polygon":
      return polygon(geometry.coordinates);
    case "MultiPolygon":
      return multi(geometry.coordinates.map(polygon));
    case "GeometryCollection":
      return multi(geometry.geometries.map(kmlGeometry));
  }
}

function toKml({ tracks, features }: ExportData): string[] {
  const placemark = ({ name, description, color, feature }: ExportFeature, time = "") => {
    // KML writes colors as alpha, blue, green, red
    const [r, g, b] = [1, 3, 5].map((at) => hexColor(color).slice(at, at + 2));
    const bgr = `${b}${g}${r}`;
    return (
      `<Placemark><name>${escapeXml(name)}</name>` +
      (description ? `<description>${escapeXml(description)}</description>` : "") +
      time +
      `<Style><LineStyle><color>ff${bgr}</color><width>3</width></LineStyle>` +
      `<PolyStyle><color>40${bgr}</color></PolyStyle></Style>` +
      `${kmlGeometry(feature.geometry)}</Placemark>\n`
    );
  };
  // Lines have no time per point. Google's own gx:Track has, but not every program reads it.
  const timeSpan = (segments: TrackPoint[][]) => {
    const begin = segments[0]?.[0]?.time;
    const end = segments.at(-1)?.at(-1)?.time;
    return begin != undefined && end != undefined
      ? `<TimeSpan><begin>${begin}</begin><end>${end}</end></TimeSpan>`
      : "";
  };
  return [
    XML_HEADER,
    '<kml xmlns="http://www.opengis.net/kml/2.2"><Document>\n',
    ...tracks.map((track) =>
      placemark(
        { name: track.name, color: track.color, feature: trackToFeature(track) },
        timeSpan(track.segments),
      ),
    ),
    ...features.map((feature) => placemark(feature)),
    "</Document></kml>\n",
  ];
}

const FORMATS: Record<GeodataFormat, { type: string; write: (data: ExportData) => string[] }> = {
  geojson: { type: "application/geo+json", write: toGeoJson },
  gpx: { type: "application/gpx+xml", write: toGpx },
  kml: { type: "application/vnd.google-earth.kml+xml", write: toKml },
};

/** The file for `data`, named after its topic when it holds a single track. */
export function createGeodataFile(
  data: ExportData,
  format: GeodataFormat,
): { blob: Blob; fileName: string } {
  // A track whose receiver never had a fix has nothing to write
  const tracks = data.tracks.filter(({ segments }) => segments.length > 0);
  const { type, write } = FORMATS[format];
  const name =
    tracks.length === 1
      ? tracks[0]!.name.replace(/^\/+/, "").replace(/[^\p{L}\p{N}_-]+/gu, "_")
      : "";
  return {
    blob: new Blob(write({ tracks, features: data.features }), { type }),
    fileName: `${name || "map"}.${format}`,
  };
}
