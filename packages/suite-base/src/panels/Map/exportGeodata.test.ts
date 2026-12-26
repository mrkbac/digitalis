/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import type { Feature, FeatureCollection, Geometry } from "geojson";

import { createGeodataFile, ExportData, geoJsonToExport, trackToExport } from "./exportGeodata";
import { TrackStore } from "./track";

const SEC = 1_700_000_000; // 2023-11-14T22:13:20Z

function track(
  fixes: { lat: number; lon: number; alt?: number; status?: number; sec?: number }[],
  topic = "/gps/fix",
): TrackStore {
  const store = new TrackStore(topic);
  fixes.forEach(({ lat, lon, alt, status, sec = SEC }, i) => {
    store.push({
      topic,
      schemaName: "sensor_msgs/NavSatFix",
      receiveTime: { sec: sec + i, nsec: 250_000_000 },
      sizeInBytes: 0,
      message: {
        latitude: lat,
        longitude: lon,
        altitude: alt,
        status: status == undefined ? undefined : { status, service: 1 },
      },
    });
  });
  return store;
}

const shape = (geometry: Geometry, name = "Shape"): ExportData => ({
  tracks: [],
  features: [
    { name, color: "#112233", feature: { type: "Feature", geometry, properties: { name } } },
  ],
});

const text = async (data: ExportData, format: "geojson" | "gpx" | "kml") =>
  await createGeodataFile(data, format).blob.text();
const xml = async (data: ExportData, format: "gpx" | "kml") => {
  const doc = new DOMParser().parseFromString(await text(data, format), "application/xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  return doc;
};
const all = (doc: Document, tag: string) =>
  [...doc.getElementsByTagName(tag)].map((element) => element.textContent);

describe("track export", () => {
  const TWO = [
    { lat: 48.1, lon: 11.5, alt: 519.125 },
    { lat: 48.2, lon: 11.6 },
  ];
  const data = () => ({ tracks: [trackToExport(track(TWO), "#ff8000")], features: [] });

  it("writes GeoJSON with positions, altitude, times, and color", async () => {
    const { features } = JSON.parse(await text(data(), "geojson")) as FeatureCollection;
    expect(features).toEqual([
      {
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: [
            [11.5, 48.1, 519.125],
            [11.6, 48.2],
          ],
        },
        properties: {
          name: "/gps/fix",
          stroke: "#ff8000",
          coordTimes: ["2023-11-14T22:13:20.250Z", "2023-11-14T22:13:21.250Z"],
        },
      },
    ]);
  });

  it("writes GPX track points with elevation and time", async () => {
    expect(await text(data(), "gpx")).toContain(
      '<trkpt lat="48.1" lon="11.5"><ele>519.125</ele><time>2023-11-14T22:13:20.250Z</time></trkpt>',
    );
  });

  it("writes KML lines with the color as alpha, blue, green, red", async () => {
    const doc = await xml(data(), "kml");
    expect(all(doc, "coordinates")).toEqual(["11.5,48.1,519.125 11.6,48.2"]);
    expect(doc.querySelector("LineStyle color")?.textContent).toBe("ff0080ff");
    expect(all(doc, "begin")).toEqual(["2023-11-14T22:13:20.250Z"]);
    expect(all(doc, "end")).toEqual(["2023-11-14T22:13:21.250Z"]);
  });

  it("leaves out positions without a fix and starts a new segment after them", async () => {
    const store = track([
      { lat: 1, lon: 1, status: 0 },
      { lat: 2, lon: 2, status: 0 },
      { lat: 0, lon: 0, status: -1 },
      { lat: 3, lon: 3, status: 0 },
    ]);
    const gaps = { tracks: [trackToExport(store, "red")], features: [] };
    const doc = await xml(gaps, "gpx");
    const segments = [...doc.getElementsByTagName("trkseg")];
    expect(segments.map((segment) => segment.children.length)).toEqual([2, 1]);

    const { features } = JSON.parse(await text(gaps, "geojson")) as FeatureCollection;
    expect(features[0]!.geometry).toEqual({
      type: "MultiLineString",
      coordinates: [
        [
          [1, 1],
          [2, 2],
        ],
        [
          [3, 3],
          [3, 3],
        ],
      ],
    });
  });

  it("writes no times when the recording's clock doesn't start at a date", async () => {
    const store = track([{ lat: 1, lon: 1, sec: 5 }]);
    const relative = { tracks: [trackToExport(store, "red")], features: [] };
    expect(all(await xml(relative, "gpx"), "time")).toEqual([]);
    expect(all(await xml(relative, "kml"), "TimeSpan")).toEqual([]);
    expect(await text(relative, "geojson")).not.toContain("coordTimes");
  });

  it("names the file after a single track", () => {
    const one = trackToExport(track(TWO), "red");
    const other = trackToExport(track(TWO, "/gps/other"), "red");
    const noFix = trackToExport(track([{ lat: 0, lon: 0, status: -1 }], "/gps/lost"), "red");
    const name = (tracks: ExportData["tracks"]) =>
      createGeodataFile({ tracks, features: [] }, "gpx").fileName;
    expect(name([one])).toBe("gps_fix.gpx");
    expect(name([one, noFix])).toBe("gps_fix.gpx");
    expect(name([one, other])).toBe("map.gpx");
  });
});

describe("feature export", () => {
  it("keeps GeoJSON features with a position and adds their topic", () => {
    const feature: Feature = {
      type: "Feature",
      geometry: { type: "Point", coordinates: [1, 2] },
      properties: { name: "Dock", level: 3, style: { color: "blue" } },
    };
    const noPlace = { type: "Feature", geometry: null, properties: {} };
    const noNumbers = [["<x/>", 2], [1, null], []].map((coordinates) => ({
      ...feature,
      geometry: { type: "Point", coordinates },
    }));
    const features = [feature, noPlace, ...noNumbers];
    const geojson = JSON.stringify({ type: "FeatureCollection", features });
    const message = {
      topic: "/zones",
      schemaName: "foxglove.GeoJSON",
      receiveTime: { sec: 1, nsec: 0 },
      sizeInBytes: 0,
      message: { geojson: geojson ?? "" },
    };
    expect(geoJsonToExport(message, "red")).toEqual([
      {
        name: "Dock",
        color: "blue",
        feature: { ...feature, properties: { ...feature.properties, topic: "/zones" } },
      },
    ]);
  });

  it("writes points as GPX waypoints before the tracks", async () => {
    const point = shape({ type: "Point", coordinates: [1, 2, 3] }, "Dock").features;
    const line = shape({
      type: "LineString",
      coordinates: [
        [1, 2],
        [3, 4],
      ],
    }).features;
    const doc = await xml({ tracks: [], features: [...line, ...point] }, "gpx");
    expect([...doc.documentElement.children].map((element) => element.tagName)).toEqual([
      "wpt",
      "trk",
    ]);
    expect(doc.querySelector("wpt")?.outerHTML).toContain("<ele>3</ele><name>Dock</name>");
  });

  it("writes areas as outlines in GPX and with their holes in KML", async () => {
    const ring = (size: number) => [
      [0, 0],
      [size, 0],
      [size, size],
      [0, 0],
    ];
    const area = shape({ type: "Polygon", coordinates: [ring(4), ring(1)] });
    expect((await xml(area, "gpx")).getElementsByTagName("trkseg")).toHaveLength(2);
    const kml = await xml(area, "kml");
    expect(all(kml, "outerBoundaryIs")).toEqual(["0,0 4,0 4,4 0,0"]);
    expect(all(kml, "innerBoundaryIs")).toEqual(["0,0 1,0 1,1 0,0"]);
  });

  it("escapes names and drops characters XML can't hold", async () => {
    const point = shape(
      { type: "Point", coordinates: [1, 2] },
      'A & <b> "c"\u0007\uFFFE\uFFFF\uD800',
    );
    expect(all(await xml(point, "gpx"), "name")).toEqual(['A & <b> "c"']);
    expect(all(await xml(point, "kml"), "name")).toEqual(['A & <b> "c"']);
  });
});
