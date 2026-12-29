/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import JSZip from "jszip";

import { proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

import { loadGeodata, openGeodataFile, parseGeodata } from "./geodataFile";
import { clearOpenedFiles } from "./openedFiles";

vi.mock("@digitalis/suite-base/util/httpProxy", () => ({ proxiedFetch: vi.fn() }));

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
        features: [
          styled,
          leaflet,
          noPlace,
          point(["a", 1]),
          point([]),
          { ...noPlace, geometry: { type: "GeometryCollection" } },
          null,
        ],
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
    ["an unknown kind of place", json({ type: "Spot", coordinates: [8, 47] }), "Not a GeoJSON"],
    [
      "only unknown kinds of places",
      json({ type: "Feature", geometry: { type: "Spot", coordinates: [8, 47] }, properties: {} }),
      "no points",
    ],
    ["features that aren't a list", json({ type: "FeatureCollection" }), "Not a GeoJSON"],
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

  it.each([
    "urn:ogc:def:crs:OGC:1.3:CRS84",
    "EPSG:4326",
    "urn:ogc:def:crs:EPSG::4326",
    "urn:ogc:def:crs:EPSG:6.6:4326",
  ])("knows %s as WGS 84", async (name) => {
    const { bounds } = await parseGeodata(
      json({ ...point([8, 47]), crs: { properties: { name } } }),
    );
    expect(bounds[0]).toEqual([8, 47]);
  });

  it("stops unpacking an archive that gets too large", async () => {
    const kmz = await new JSZip()
      .file("doc.kml", " ".repeat(1_000_000))
      .generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
    expect(kmz.byteLength).toBeLessThan(10_000);
    await expect(parseGeodata(kmz, 500_000)).rejects.toThrow("larger than 0.5 MB");
  });
});

describe("loadGeodata", () => {
  const { signal } = new AbortController();

  it("reads a file from a server, unless it is too large", async () => {
    vi.mocked(proxiedFetch).mockResolvedValueOnce(new Response(KML));
    const { features } = await loadGeodata("https://example.com/a.kml", signal);
    expect(features.features).toHaveLength(1);

    const headers = { "content-length": "100000001" };
    vi.mocked(proxiedFetch).mockResolvedValueOnce(new Response(KML, { headers }));
    await expect(loadGeodata("https://example.com/b.kml", signal)).rejects.toThrow("100 MB");
  });
});

describe("openGeodataFile", () => {
  it("keeps the file for its layer, under the same URL when it is opened again", async () => {
    const { signal } = new AbortController();
    const file = { arrayBuffer: async () => encode(KML) } as File;
    const { url, geodata } = await openGeodataFile(file);
    expect(await loadGeodata(url, signal)).toEqual(geodata);
    expect((await openGeodataFile(file)).url).toBe(url);
    await expect(loadGeodata("map-file:other", signal)).rejects.toThrow("does not have");
  });

  it("names a file the same without a secure context, and forgets it once cleared", async () => {
    const { signal } = new AbortController();
    const file = { arrayBuffer: async () => encode(KML) } as File;
    const { url } = await openGeodataFile(file);
    vi.stubGlobal("crypto", {});
    expect((await openGeodataFile(file)).url).toBe(url);
    vi.unstubAllGlobals();

    await clearOpenedFiles();
    await expect(loadGeodata(url, signal)).rejects.toThrow("does not have");
  });
});
