// SPDX-License-Identifier: MPL-2.0

import type { FeatureCollection, GeoJSON, Geometry, Position } from "geojson";

import { filterMap } from "@digitalis/den/collection";
import { proxiedFetch } from "@digitalis/suite-base/util/httpProxy";
import { createKeyValueStore } from "@digitalis/suite-base/util/idbKeyValueStore";
import { omitUndefined } from "@digitalis/suite-base/util/omitUndefined";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";

import type { LngLat } from "./geo";
import { LOCAL_FILE_SCHEME } from "./layers";
import { featuresOf, type GeoJsonStyle } from "./support";

export const GEODATA_EXTENSIONS: `.${string}`[] = [".geojson", ".json", ".gpx", ".kml", ".kmz"];

export type Geodata = {
  /** Properties: `name`, and the file's own look as `c`olor, `fc`, `fo` (fill) and `w`idth. */
  features: FeatureCollection;
  /** South-west and north-east corner */
  bounds: [LngLat, LngLat];
};

// Opened files stay in this browser. A layout only names them, as it may be synced or shared.
const files = createKeyValueStore("lichtblick-map-files", "files");

async function contentId(content: ArrayBuffer): Promise<string> {
  // Only in secure contexts. By content, so that opening a file again repairs its layers.
  if (!("subtle" in crypto)) {
    return randomUUID();
  }
  const digest = await crypto.subtle.digest("SHA-256", content);
  return Array.from(new Uint8Array(digest, 0, 16), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Reads a picked file and keeps a copy; its `url` loads it again with `loadGeodata`. */
export async function openGeodataFile(file: File): Promise<{ url: string; geodata: Geodata }> {
  const content = await file.arrayBuffer();
  const geodata = await parseGeodata(content);
  const id = await contentId(content);
  await files.set(id, content);
  return { url: `${LOCAL_FILE_SCHEME}${id}`, geodata };
}

export async function loadGeodata(url: string, signal: AbortSignal): Promise<Geodata> {
  if (url.startsWith(LOCAL_FILE_SCHEME)) {
    const content = await files.get<ArrayBuffer>(url.slice(LOCAL_FILE_SCHEME.length));
    if (!content) {
      throw new Error("This file was opened in another browser. Open it here once, too.");
    }
    return await parseGeodata(content);
  }
  const response = await proxiedFetch(url, { signal });
  if (!response.ok) {
    throw new Error(`Failed to load file (HTTP ${response.status})`);
  }
  return await parseGeodata(await response.arrayBuffer());
}

/** Reads GeoJSON, GPX, KML or KMZ, whichever the content is. */
export async function parseGeodata(content: ArrayBuffer): Promise<Geodata> {
  const text = new TextDecoder().decode(await unzipKmz(content)).trimStart();
  const parsed = text.startsWith("<") ? await parseXml(text) : parseJson(text);

  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  const isNumber = (value: unknown) => typeof value === "number" && isFinite(value);
  const features = filterMap(featuresOf(parsed), ({ feature, style }) => {
    // Files hold features without a place, too
    const geometry = feature.geometry as Geometry | null;
    if (!geometry) {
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
  const { type, crs } = (parsed ?? {}) as {
    type?: unknown;
    crs?: { properties?: { name?: unknown } };
  };
  if (typeof type !== "string") {
    throw new Error("Not a GeoJSON, GPX or KML file");
  }
  // From before the standard settled on WGS 84
  const system = crs?.properties?.name;
  if (typeof system === "string" && !/CRS:?84|EPSG:+4326$/i.test(system)) {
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

/** The KML inside a KMZ archive; other content as it is. */
async function unzipKmz(content: ArrayBuffer): Promise<ArrayBuffer> {
  const [p, k] = new Uint8Array(content, 0, Math.min(2, content.byteLength));
  if (p !== 0x50 || k !== 0x4b) {
    return content;
  }
  const { default: JSZip } = await import("jszip");
  const [kml] = (await JSZip.loadAsync(content)).file(/\.kml$/i);
  if (!kml) {
    throw new Error("The archive has no KML file");
  }
  return await kml.async("arraybuffer");
}
