/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import JSZip from "jszip";

import { loadGeodata, openGeodataFile, parseGeodata } from "./geodataFile";

const encode = (text: string) => new TextEncoder().encode(text).buffer;
const point = (coordinates: unknown, properties: unknown = {}) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates },
  properties,
});
const json = (value: unknown) => encode(JSON.stringify(value) ?? "");

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>Field</name>
<Style><LineStyle><color>ff0080ff</color><width>4</width></LineStyle></Style>
<LineString><coordinates>8,47,400 9,48</coordinates></LineString></Placemark></Document></kml>`;

describe("parseGeodata", () => {
  it("reads GeoJSON with the features' names and looks, and its bounds", async () => {
    const styled = point([9, 48], { name: "Dock", stroke: "#ff0000", "fill-opacity": 0.5 });
    const leaflet = point([8, 47], { style: { color: "blue", weight: 2 } });
    const noPlace = { type: "Feature", geometry: null, properties: {} };
    const { features, bounds } = await parseGeodata(
      json({
        type: "FeatureCollection",
        features: [styled, leaflet, noPlace, point(["a", 1]), point([])],
      }),
    );
    expect(features.features.map(({ properties }) => properties)).toEqual([
      { name: "Dock", c: "#ff0000", fc: "#ff0000", fo: 0.5 },
      { c: "blue", fc: "blue", w: 2 },
    ]);
    expect(bounds).toEqual([
      [8, 47],
      [9, 48],
    ]);
  });

  it("reads tracks and waypoints of GPX", async () => {
    const { features } = await parseGeodata(
      encode(`<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
        <wpt lat="47" lon="8"><name>Start</name></wpt>
        <trk><name>Way</name><trkseg><trkpt lat="47" lon="8"/><trkpt lat="48" lon="9"/></trkseg></trk>
      </gpx>`),
    );
    expect(
      features.features.map(({ geometry, properties }) => [geometry.type, properties?.name]),
    ).toEqual(
      expect.arrayContaining([
        ["Point", "Start"],
        ["LineString", "Way"],
      ]),
    );
  });

  it("reads KML with its colors, also when zipped as KMZ", async () => {
    const kmz = await new JSZip().file("doc.kml", KML).generateAsync({ type: "arraybuffer" });
    for (const content of [encode(KML), kmz]) {
      const { features } = await parseGeodata(content);
      expect(features.features).toEqual([
        {
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates: [
              [8, 47, 400],
              [9, 48],
            ],
          },
          properties: { name: "Field", c: "#ff8000", fc: "#ff8000", w: 4 },
        },
      ]);
    }
  });

  it.each([
    ["other text", encode("lat,lon\n1,2"), "Not a GeoJSON, GPX or KML file"],
    ["other JSON", json({ layout: 1 }), "Not a GeoJSON, GPX or KML file"],
    ["other XML", encode("<svg/>"), "Not a GeoJSON, GPX or KML file"],
    ["a file without places", json({ type: "FeatureCollection", features: [] }), "no points"],
    ["projected coordinates", json(point([500_000, 5_200_000])), "aren't longitude and latitude"],
    [
      "another coordinate system",
      json({ ...point([1, 2]), crs: { properties: { name: "urn:ogc:def:crs:EPSG::25832" } } }),
      "The file uses urn:ogc:def:crs:EPSG::25832",
    ],
  ])("rejects %s", async (_name, content, message) => {
    await expect(parseGeodata(content)).rejects.toThrow(message);
  });
});

describe("openGeodataFile", () => {
  it("keeps the file for its layer, under the same URL when it is opened again", async () => {
    const { signal } = new AbortController();
    const file = { arrayBuffer: async () => encode(KML) } as File;
    const { url, geodata } = await openGeodataFile(file);
    expect(await loadGeodata(url, signal)).toEqual(geodata);
    expect((await openGeodataFile(file)).url).toBe(url);
    await expect(loadGeodata("map-file:other", signal)).rejects.toThrow("another browser");
  });
});
