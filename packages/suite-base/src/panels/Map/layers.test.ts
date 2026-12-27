// SPDX-License-Identifier: MPL-2.0

import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import type { LayerSpecification, StyleSpecification } from "maplibre-gl";

import { emptyOverlayData, overlayStyle } from "./features";
import {
  composeStyle,
  geodataLayerIds,
  MapLayer,
  validateSourceUrl,
  vectorGroup,
  withBuildings3d,
} from "./layers";

const VECTOR_URL = "https://example.com/style.json";
const vectorStyle: StyleSpecification = {
  version: 8,
  glyphs: "https://example.com/fonts/{fontstack}/{range}.pbf",
  sources: { tiles: { type: "vector", url: "https://example.com/tiles.json" } },
  layers: [
    {
      id: "background",
      type: "background",
      paint: { "background-color": "#fff" },
    },
    {
      id: "water",
      type: "fill",
      source: "tiles",
      "source-layer": "water",
      paint: {
        "fill-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.5, 10, 1],
      },
    },
    {
      id: "roads",
      type: "line",
      source: "tiles",
      "source-layer": "transportation",
    },
    {
      id: "district-border",
      type: "line",
      source: "tiles",
      "source-layer": "boundary",
    },
    { id: "river", type: "line", source: "tiles", "source-layer": "waterway" },
    {
      id: "labels",
      type: "symbol",
      source: "tiles",
      "source-layer": "place",
      layout: { "text-field": "{name}" },
    },
  ],
};

const layer = (props: Partial<MapLayer> & Pick<MapLayer, "id" | "source">): MapLayer => ({
  visible: true,
  opacity: 1,
  ...props,
});

function compose(layers: MapLayer[]) {
  return composeStyle({
    layers,
    vectorStyles: new Map([[VECTOR_URL, vectorStyle]]),
    geoTiffs: new Map([
      [
        "https://example.com/ortho.tif",
        {
          tiles: "geotiff://0/{z}/{x}/{y}",
          bounds: [0, 0, 1, 1],
          maxZoom: 12,
          dispose: () => {},
        },
      ],
    ]),
    projection: "mercator",
    overlay: overlayStyle(emptyOverlayData()),
  });
}

vi.stubGlobal("devicePixelRatio", 1);

describe("composeStyle", () => {
  it("produces a valid style for every kind of layer", () => {
    const style = compose([
      layer({
        id: "labels",
        source: "custom",
        custom: { kind: "vector", url: VECTOR_URL },
      }),
      layer({ id: "dem", source: "mapterhorn", terrain: true, opacity: 0.5 }),
      layer({
        id: "ortho",
        source: "custom",
        custom: { kind: "geotiff", url: "https://example.com/ortho.tif" },
      }),
      layer({
        id: "custom",
        source: "custom",
        custom: { kind: "raster", url: "pmtiles://x.pmtiles" },
      }),
      layer({ id: "base", source: "esri-imagery" }),
    ]);
    expect(validateStyleMin(style)).toEqual([]);
    expect(style.terrain).toEqual({ source: "dem:terrain", exaggeration: 1 });
    expect(style.sources.custom).toMatchObject({ url: "pmtiles://x.pmtiles" });
    expect(style.sources.ortho).toMatchObject({
      tiles: ["geotiff://0/{z}/{x}/{y}"],
      bounds: [0, 0, 1, 1],
      maxzoom: 12,
    });
    expect(style.glyphs).toBe(vectorStyle.glyphs);
  });

  it("leaves out glyphs and sprite of a vector style without them", () => {
    const { glyphs: _glyphs, sprite: _sprite, ...bare } = vectorStyle;
    const style = composeStyle({
      layers: [
        {
          id: "v",
          source: "custom",
          custom: { kind: "vector", url: VECTOR_URL },
          visible: true,
          opacity: 1,
        },
      ],
      vectorStyles: new Map([[VECTOR_URL, bare]]),
      geoTiffs: new Map(),
      projection: "mercator",
      overlay: { sources: {}, layers: [] },
    });
    // Present but undefined, they make MapLibre reject the whole style
    expect(Object.keys(style)).not.toContain("glyphs");
    expect(Object.keys(style)).not.toContain("sprite");
  });

  it("stacks the first layer on top, below the panel's data overlay", () => {
    const ids = compose([
      layer({ id: "top", source: "esri-labels" }),
      layer({ id: "bottom", source: "esri-imagery" }),
      layer({ id: "hidden", source: "osm", visible: false }),
    ]).layers.map((l) => l.id);
    expect(ids.indexOf("bottom")).toBeLessThan(ids.indexOf("top"));
    expect(ids).not.toContain("hidden");
    expect(ids.indexOf("top")).toBeLessThan(ids.indexOf("lb:track"));
  });

  it("namespaces vector styles and can keep only roads and labels", () => {
    const style = compose([
      layer({
        id: "v",
        source: "custom",
        custom: { kind: "vector", url: VECTOR_URL },
        vectorContent: "lines-labels",
        opacity: 0.5,
      }),
    ]);
    const ids = style.layers.map((l) => l.id).filter((id) => id.startsWith("v:"));
    expect(ids).toEqual(["v:roads", "v:labels"]);
    expect(style.sources["v:tiles"]).toBeDefined();
    expect(style.layers.find((l) => l.id === "v:roads")).toMatchObject({
      source: "v:tiles",
      paint: { "line-opacity": 0.5 },
    });
    expect(validateStyleMin(style)).toEqual([]);
  });

  it("stays valid with a vector style that has no glyphs or sprite", () => {
    const { glyphs: _glyphs, ...bare } = { ...vectorStyle, layers: vectorStyle.layers.slice(0, 4) };
    const style = composeStyle({
      layers: [
        layer({ id: "base", source: "custom", custom: { kind: "vector", url: VECTOR_URL } }),
      ],
      vectorStyles: new Map([[VECTOR_URL, bare]]),
      geoTiffs: new Map(),
      projection: "mercator",
      overlay: { sources: {}, layers: [] },
    });
    expect(validateStyleMin(style)).toEqual([]);
  });

  it("draws a file's features in their own colors or the layer's", () => {
    const url = "map-file:1";
    const file = (id: string, props: Partial<MapLayer> = {}) =>
      layer({ id, source: "custom", custom: { kind: "geodata", url }, ...props });
    const data = { type: "FeatureCollection" as const, features: [] };
    const layers = [
      file("top", { color: "#00ff00", opacity: 0.5 }),
      file("hidden", { visible: false }),
    ];
    const style = composeStyle({
      layers,
      vectorStyles: new Map(),
      geoTiffs: new Map(),
      geodata: new Map([[url, data]]),
      projection: "mercator",
      overlay: { sources: {}, layers: [] },
    });
    expect(validateStyleMin(style)).toEqual([]);
    expect(Object.keys(style.sources)).toEqual(["top"]);
    const line = style.layers.find(({ type }) => type === "line");
    expect(line?.paint).toMatchObject({
      "line-color": ["coalesce", ["get", "c"], "#00ff00"],
      "line-opacity": 0.5,
    });
    expect(geodataLayerIds(layers)).toEqual(["top:point", "top:line", "top:fill"]);
  });

  it("scales zoom-dependent opacity without breaking the expression", () => {
    const style = compose([
      layer({
        id: "v",
        source: "custom",
        custom: { kind: "vector", url: VECTOR_URL },
        opacity: 0.5,
      }),
    ]);
    expect(style.layers.find((l) => l.id === "v:water")).toMatchObject({
      paint: {
        "fill-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.25, 10, 0.5],
      },
    });
    expect(validateStyleMin(style)).toEqual([]);
  });

  it("skips sources that aren't usable yet", () => {
    const style = compose([
      layer({
        id: "empty",
        source: "custom",
        custom: { kind: "raster", url: "" },
      }),
      layer({
        id: "loading",
        source: "custom",
        custom: { kind: "vector", url: "https://x/other.json" },
      }),
    ]);
    expect(style.layers.every((l) => l.id.startsWith("lb:"))).toBe(true);
  });
});

describe("validateSourceUrl", () => {
  it("accepts MapLibre placeholders and rejects others", () => {
    expect(validateSourceUrl({ kind: "raster", url: "https://t/{z}/{x}/{y}.png" })).toBeUndefined();
    expect(validateSourceUrl({ kind: "raster", url: "https://t/{quadkey}" })).toBeUndefined();
    expect(validateSourceUrl({ kind: "raster", url: "https://{s}.t/{z}/{x}/{y}" })).toMatch(
      /\{s\}/,
    );
    expect(validateSourceUrl({ kind: "vector", url: "tiles.example.com" })).toMatch(/http/);
  });
});

describe("withBuildings3d", () => {
  const building: LayerSpecification = {
    id: "building",
    type: "fill",
    source: "openmaptiles",
    "source-layer": "building",
    paint: { "fill-color": "#ccc" },
  };
  const labels: LayerSpecification = {
    id: "labels",
    type: "symbol",
    source: "openmaptiles",
  };

  it("extrudes buildings after the flat building layer", () => {
    const layers = withBuildings3d([building, labels], { enabled: true });
    expect(layers.map((l) => l.id)).toEqual(["building", "building-3d", "labels"]);
    expect(layers[1]).toMatchObject({
      type: "fill-extrusion",
      paint: { "fill-extrusion-color": "#ccc" },
    });
  });

  it("keeps a style's own extrusion, removes it when off, and ignores styles without buildings", () => {
    const extruded = withBuildings3d([building], { enabled: true });
    expect(withBuildings3d(extruded, { enabled: true })).toBe(extruded);
    expect(withBuildings3d(extruded, { enabled: false }).map((l) => l.id)).toEqual(["building"]);
    expect(withBuildings3d([labels], { enabled: true })).toEqual([labels]);
  });
});

describe("vectorGroup", () => {
  it.each([
    [{ id: "poi", type: "symbol", source: "t", "source-layer": "poi" }, "pois"],
    [{ id: "place", type: "symbol", source: "t", "source-layer": "place" }, "labels"],
    [{ id: "road", type: "line", source: "t", "source-layer": "transportation" }, "roads"],
    [{ id: "oneway", type: "symbol", source: "t", "source-layer": "transportation" }, "roads"],
    [{ id: "name", type: "symbol", source: "t", "source-layer": "transportation_name" }, "labels"],
    [{ id: "b", type: "fill-extrusion", source: "t", "source-layer": "building" }, "buildings"],
    [{ id: "border", type: "line", source: "t", "source-layer": "boundary" }, "boundaries"],
    [{ id: "river", type: "line", source: "t", "source-layer": "waterway" }, "areas"],
    [{ id: "background", type: "background" }, "areas"],
  ] as [LayerSpecification, string][])("%j is %s", (styleLayer, group) => {
    expect(vectorGroup(styleLayer)).toBe(group);
  });
});
