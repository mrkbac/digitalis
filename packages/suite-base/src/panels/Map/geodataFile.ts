// SPDX-License-Identifier: MPL-2.0

import type { FeatureCollection, GeoJSON, Geometry, Position } from "geojson";
import type { JSZipObject, JSZipStreamHelper } from "jszip";

import { filterMap } from "@digitalis/den/collection";
import { proxiedFetch } from "@digitalis/suite-base/util/httpProxy";
import { omitUndefined } from "@digitalis/suite-base/util/omitUndefined";
import { toError } from "@digitalis/suite-base/util/toError";

import type { LngLat } from "./geo";
import { LOCAL_FILE_SCHEME } from "./layers";
import { openedFiles } from "./openedFiles";
import { featuresOf, type GeoJsonStyle } from "./support";

export const GEODATA_EXTENSIONS: `.${string}`[] = [".geojson", ".json", ".gpx", ".kml", ".kmz"];

export type Geodata = {
  /** Properties: `name`, and the file's own look as `c`olor, `fc`, `fo` (fill) and `w`idth. */
  features: FeatureCollection;
  /** South-west and north-east corner */
  bounds: [LngLat, LngLat];
};

/** Larger files would freeze or crash the page, as they are read in one go. */
const MAX_BYTES = 100_000_000;

const GEOMETRY_TYPES: ReadonlySet<unknown> = new Set<Geometry["type"]>([
  "Point",
  "MultiPoint",
  "LineString",
  "MultiLineString",
  "Polygon",
  "MultiPolygon",
  "GeometryCollection",
]);

/** By content, so that opening a file again repairs its layers, also in another browser. */
async function contentId(content: ArrayBuffer): Promise<string> {
  // `crypto.subtle` only exists in secure contexts
  const digest =
    "subtle" in crypto
      ? new Uint8Array(await crypto.subtle.digest("SHA-256", content))
      : (await import("@noble/hashes/sha2.js")).sha256(new Uint8Array(content));
  return Array.from(digest.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Collects chunks, and throws once they are more than `maxBytes`. */
class LimitedBuffer {
  readonly #chunks: Uint8Array[] = [];
  #size = 0;

  public constructor(private readonly maxBytes: number) {}

  public add(chunk: Uint8Array): void {
    this.#size += chunk.byteLength;
    checkSize(this.#size, this.maxBytes);
    this.#chunks.push(chunk);
  }

  public join(): ArrayBuffer {
    const all = new Uint8Array(this.#size);
    let offset = 0;
    for (const chunk of this.#chunks) {
      all.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return all.buffer;
  }
}

function checkSize(bytes: number, maxBytes: number): void {
  if (bytes > maxBytes) {
    throw new Error(`The file is larger than ${maxBytes / 1e6} MB`);
  }
}

/** Reads a picked file and keeps a copy; its `url` loads it again with `loadGeodata`. */
export async function openGeodataFile(file: File): Promise<{ url: string; geodata: Geodata }> {
  checkSize(file.size, MAX_BYTES);
  const content = await file.arrayBuffer();
  const geodata = await parseGeodata(content);
  const id = await contentId(content);
  await openedFiles.set(id, content);
  return { url: `${LOCAL_FILE_SCHEME}${id}`, geodata };
}

export async function loadGeodata(url: string, signal: AbortSignal): Promise<Geodata> {
  if (url.startsWith(LOCAL_FILE_SCHEME)) {
    const content = await openedFiles.get<ArrayBuffer>(url.slice(LOCAL_FILE_SCHEME.length));
    if (!content) {
      throw new Error("This browser does not have the file. Open it here once.");
    }
    return await parseGeodata(content);
  }
  const response = await proxiedFetch(url, { signal });
  if (!response.ok) {
    throw new Error(`Failed to load file (HTTP ${response.status})`);
  }
  checkSize(Number(response.headers.get("content-length")), MAX_BYTES);
  const content = new LimitedBuffer(MAX_BYTES);
  const reader = response.body?.getReader();
  for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
    content.add(part.value);
  }
  return await parseGeodata(content.join());
}

/** Reads GeoJSON, GPX, KML or KMZ, whichever the content is. */
export async function parseGeodata(content: ArrayBuffer, maxBytes = MAX_BYTES): Promise<Geodata> {
  const text = new TextDecoder().decode(await unzipKmz(content, maxBytes)).trimStart();
  const parsed = text.startsWith("<") ? await parseXml(text) : parseJson(text);

  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  const isNumber = (value: unknown) => typeof value === "number" && isFinite(value);
  const features = filterMap(featuresOf(parsed), ({ feature, style }) => {
    // Files hold features without a place, too
    const geometry = feature.geometry as Geometry | null;
    if (!isGeometry(geometry)) {
      return undefined;
    }
    const positions = positionsOf(geometry);
    if (!positions.every(([lon, lat]) => isNumber(lon) && isNumber(lat))) {
      return undefined;
    }
    for (const [lon, lat] of positions) {
      west = Math.min(west, lon!);
      south = Math.min(south, lat!);
      east = Math.max(east, lon!);
      north = Math.max(north, lat!);
    }
    return { type: "Feature" as const, geometry, properties: look(feature.properties, style) };
  });
  if (west > east) {
    throw new Error("The file has no points, lines or areas");
  }
  if (south < -90 || north > 90 || west < -360 || east > 360) {
    throw new Error("The coordinates aren't longitude and latitude. Save the file as WGS 84.");
  }
  return {
    features: { type: "FeatureCollection", features },
    bounds: [
      [west, south],
      [east, north],
    ],
  };
}

function isGeometry(geometry: Geometry | null): geometry is Geometry {
  return (
    GEOMETRY_TYPES.has(geometry?.type) &&
    (geometry?.type !== "GeometryCollection" ||
      (Array.isArray(geometry.geometries) && geometry.geometries.every(isGeometry)))
  );
}

function positionsOf(geometry: Geometry): Position[] {
  if (geometry.type === "GeometryCollection") {
    return geometry.geometries.flatMap(positionsOf);
  }
  const positions: Position[] = [];
  const walk = (coordinates: unknown) => {
    if (Array.isArray(coordinates) && Array.isArray(coordinates[0])) {
      coordinates.forEach(walk);
    } else {
      positions.push(Array.isArray(coordinates) ? coordinates : []);
    }
  };
  walk(geometry.coordinates);
  return positions;
}

/** The look from the simplestyle properties that many tools write, or a `style` like Leaflet's. */
function look(properties: Record<string, unknown> | null, style: GeoJsonStyle) {
  const p = properties ?? {};
  const text = (...values: unknown[]) =>
    values.find((value): value is string => typeof value === "string" && value !== "");
  const number = (...values: unknown[]) =>
    values.find((value): value is number => typeof value === "number" && isFinite(value));
  const color = text(p.stroke, p["marker-color"], p["icon-color"], style.color);
  return omitUndefined({
    name: text(p.name, p.title),
    c: color ?? text(p.fill, style.fillColor),
    fc: text(p.fill, style.fillColor, color),
    fo: number(p["fill-opacity"], style.fillOpacity),
    w: number(p["stroke-width"], style.weight),
  });
}

function parseJson(text: string): GeoJSON {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Not a GeoJSON, GPX or KML file");
  }
  const { type, features, crs } = (parsed ?? {}) as {
    type?: unknown;
    features?: unknown;
    crs?: { properties?: { name?: unknown } };
  };
  const isGeoJson =
    type === "FeatureCollection"
      ? Array.isArray(features)
      : type === "Feature" || GEOMETRY_TYPES.has(type);
  if (!isGeoJson) {
    throw new Error("Not a GeoJSON, GPX or KML file");
  }
  // From before the standard settled on WGS 84, e.g. urn:ogc:def:crs:EPSG:6.6:4326
  const system = crs?.properties?.name;
  if (typeof system === "string" && !/CRS:?84|EPSG[:/](?:[\d.]*[:/])*4326$/i.test(system)) {
    throw new Error(`The file uses ${system}. Save it as WGS 84 (EPSG:4326).`);
  }
  return parsed as GeoJSON;
}

async function parseXml(text: string): Promise<GeoJSON> {
  const document = new DOMParser().parseFromString(text, "application/xml");
  // Loaded on first use, like the zip reader below
  const { gpx, kml } = await import("@tmcw/togeojson");
  switch (document.documentElement.localName) {
    case "gpx":
      return gpx(document);
    case "kml":
      return kml(document) as GeoJSON;
    default:
      throw new Error("Not a GeoJSON, GPX or KML file");
  }
}

type StreamableZipObject = JSZipObject & {
  internalStream: (type: "uint8array") => JSZipStreamHelper<Uint8Array>;
};

/** The KML inside a KMZ archive; other content as it is. */
async function unzipKmz(content: ArrayBuffer, maxBytes: number): Promise<ArrayBuffer> {
  const [p, k] = new Uint8Array(content, 0, Math.min(2, content.byteLength));
  if (p !== 0x50 || k !== 0x4b) {
    return content;
  }
  const { default: JSZip } = await import("jszip");
  const [kml] = (await JSZip.loadAsync(content)).file(/\.kml$/i);
  if (!kml) {
    throw new Error("The archive has no KML file");
  }
  // A small archive can hold a huge file, so it is unpacked in parts. JSZip documents this method,
  // but its types lack it.
  const stream = (kml as StreamableZipObject).internalStream("uint8array");
  const unpacked = new LimitedBuffer(maxBytes);
  await new Promise<void>((resolve, reject) => {
    stream
      .on("data", (chunk) => {
        try {
          unpacked.add(chunk);
        } catch (error) {
          stream.pause();
          reject(toError(error));
        }
      })
      .on("error", reject)
      .on("end", resolve)
      .resume();
  });
  return unpacked.join();
}
