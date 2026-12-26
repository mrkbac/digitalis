// SPDX-License-Identifier: MPL-2.0

import { deflateSync } from "node:zlib";

import { stripRuns } from "./TiffFile";
import { type RenderedTile, TILE_SIZE, TileRenderer } from "./TileRenderer";
import { decodeChunk } from "./decodeChunk";
import { openTestTiff, type TestImage, writeTiff } from "./testTiff";

const WORLD = 2 * Math.PI * 6378137;
const signal = new AbortController().signal;

/** A Web Mercator file whose pixels are exactly those of the map tile 10/500/300. */
const TILE = { z: 10, x: 500, y: 300 };
const TILE_GEO = {
  epsg: 3857,
  x: (TILE.x / 1024 - 0.5) * WORLD,
  y: (0.5 - TILE.y / 1024) * WORLD,
  pixelSize: WORLD / 1024 / TILE_SIZE,
};

const COLOR = (x: number, y: number, band: number) => [x % 256, y % 256, (x ^ y) % 256][band]!;

async function createRenderer(data: ArrayBuffer) {
  const { file, stats } = await openTestTiff(data);
  const decode = vi.fn(decodeChunk);
  const renderer = new TileRenderer(file, { decode, concurrency: 4, cacheBytes: 1e8 });
  return { renderer, stats, decode };
}

async function renderFinal(
  renderer: TileRenderer,
  { z, x, y }: { z: number; x: number; y: number },
): Promise<RenderedTile> {
  let tile: RenderedTile | undefined;
  await vi.waitFor(
    async () => {
      tile = await renderer.renderTile(z, x, y, signal);
      expect(tile?.isFinal).toBe(true);
    },
    { timeout: 10_000 },
  );
  return tile!;
}

function pixel({ rgba }: RenderedTile, x: number, y: number): number[] {
  return [...rgba.subarray((y * TILE_SIZE + x) * 4, (y * TILE_SIZE + x) * 4 + 4)];
}

const image = (props: Partial<TestImage> = {}): TestImage => ({
  width: TILE_SIZE,
  height: TILE_SIZE,
  bands: 3,
  sample: COLOR,
  ...props,
});

describe("TileRenderer", () => {
  it.each<[string, Partial<TestImage>, boolean?]>([
    ["strips", { rowsPerStrip: 7 }],
    ["one long strip", { rowsPerStrip: TILE_SIZE }],
    ["tiles", { tileSize: 128 }],
    ["separate bands", { isPlanar: true, rowsPerStrip: 16 }],
    [
      "compressed strips",
      { rowsPerStrip: 5, compression: 8, compress: (data) => new Uint8Array(deflateSync(data)) },
    ],
    ["16-bit big-endian samples", { bits: 16, rowsPerStrip: TILE_SIZE }, false],
  ])("draws every pixel of a file with %s", async (_name, props, littleEndian) => {
    const { renderer } = await createRenderer(
      writeTiff([image(props)], { ...TILE_GEO, littleEndian }),
    );
    const tile = await renderFinal(renderer, TILE);
    for (const [x, y] of [
      [0, 0],
      [200, 3],
      [130, 129],
      [77, 400],
      [511, 511],
    ] as const) {
      expect(pixel(tile, x, y)).toEqual([x % 256, y % 256, (x ^ y) % 256, 255]);
    }
  });

  it("reports the area and the zoom of the full resolution", async () => {
    const { renderer } = await createRenderer(writeTiff([image()], TILE_GEO));
    const [west, south, east, north] = renderer.info.bounds;
    expect(west).toBeCloseTo((500 / 1024) * 360 - 180, 6);
    expect(east).toBeCloseTo((501 / 1024) * 360 - 180, 6);
    expect(north).toBeGreaterThan(south);
    expect(renderer.info.maxZoom).toBe(10);
    expect(await renderer.renderTile(10, 502, 300, signal)).toBeUndefined();
  });

  it("makes pixels without data transparent", async () => {
    const sample = (x: number, y: number, band: number) => (x < 100 ? 9 : COLOR(x, y, band));
    const { renderer } = await createRenderer(
      writeTiff([image({ sample, noData: "9" })], TILE_GEO),
    );
    const tile = await renderFinal(renderer, TILE);
    expect(pixel(tile, 50, 50)).toEqual([0, 0, 0, 0]);
    expect(pixel(tile, 200, 50)[3]).toBe(255);
  });

  it("stretches the range of single-band files over the gray levels", async () => {
    const elevation = image({
      bands: 1,
      bits: 32,
      isFloat: true,
      noData: "-9999",
      sample: (x, y) => (y < 10 ? -9999 : 100 + x),
    });
    const { renderer } = await createRenderer(writeTiff([elevation], TILE_GEO));
    const tile = await renderFinal(renderer, TILE);
    expect(pixel(tile, 0, 100)).toEqual([0, 0, 0, 255]);
    expect(pixel(tile, 511, 100)).toEqual([255, 255, 255, 255]);
    expect(pixel(tile, 256, 100)).toEqual([128, 128, 128, 255]);
    expect(pixel(tile, 256, 5)[3]).toBe(0);
  });

  it("uses overviews when zoomed out and never reads the full image for them", async () => {
    const gray = (value: number) => () => value;
    const { renderer, stats } = await createRenderer(
      writeTiff(
        [
          image({ width: 2048, height: 2048, tileSize: 256, sample: gray(200) }),
          image({ tileSize: 256, sample: gray(50), isOverview: true }),
        ],
        TILE_GEO,
      ),
    );
    // The file covers 4 x 4 tiles at zoom 10, so one tile at zoom 8
    const tile = await renderFinal(renderer, { z: 8, x: 125, y: 75 });
    expect(pixel(tile, 256, 256)).toEqual([50, 50, 50, 255]);
    expect(stats.readBytes).toBeLessThan(512 * 512 * 3 * 1.1);
    const sharp = await renderFinal(renderer, TILE);
    expect(pixel(sharp, 256, 256)).toEqual([200, 200, 200, 255]);
  });

  it("shows a striped file without overviews early, after reading a part of it", async () => {
    const size = 8192;
    const sample = (x: number) => (x < size / 2 ? 40 : 160);
    const data = writeTiff([image({ width: size, height: size, bands: 1, sample })], TILE_GEO);
    const { renderer, stats } = await createRenderer(data);
    const first = await renderer.renderTile(6, 31, 18, signal);
    expect(first?.isFinal).toBe(false);
    expect(first!.rgba.some((value) => value > 0)).toBe(true);
    expect(stats.readBytes).toBeLessThan((size * size) / 4);

    const tile = await renderFinal(renderer, { z: 6, x: 31, y: 18 });
    // x 500..516 of zoom 10 are 0.25..1.25 of this tile
    expect(pixel(tile, 200, 450)).toEqual([0, 0, 0, 255]);
    expect(pixel(tile, 500, 450)).toEqual([255, 255, 255, 255]);
  });

  it("reads and decodes nothing for tiles that aren't needed any more", async () => {
    const { renderer, decode } = await createRenderer(writeTiff([image()], TILE_GEO));
    await expect(
      renderer.renderTile(TILE.z, TILE.x, TILE.y, AbortSignal.abort()),
    ).rejects.toThrow();
    expect(decode).not.toHaveBeenCalled();
  });

  it("places longitudes of 0 to 360 degrees on both sides of the map", async () => {
    const world = image({
      width: 360,
      height: 160,
      bands: 1,
      sample: (x) => (x < 180 ? 0 : 255),
    });
    const { renderer } = await createRenderer(
      writeTiff([world], { epsg: 4326, x: 0, y: 80, pixelSize: 1 }),
    );
    const tile = await renderFinal(renderer, { z: 0, x: 0, y: 0 });
    expect(pixel(tile, 100, 256)).toEqual([255, 255, 255, 255]); // western hemisphere
    expect(pixel(tile, 400, 256)).toEqual([0, 0, 0, 255]);
  });

  it("refuses coordinate systems it can't place", async () => {
    await expect(createRenderer(writeTiff([image()], { ...TILE_GEO, epsg: 2154 }))).rejects.toThrow(
      "Unsupported coordinate system EPSG:2154",
    );
  });
});

describe("stripRuns", () => {
  it("keeps only the strips with rows that are averaged", () => {
    expect(stripRuns(0, 16, 1, 8, 1)).toEqual([
      { y: 4, rows: 1 },
      { y: 12, rows: 1 },
    ]);
    expect(stripRuns(0, 16, 2, 8, 2).map(({ y }) => y)).toEqual([2, 6, 10, 14]);
    expect(stripRuns(0, 5, 2, 1, 1)).toEqual([
      { y: 0, rows: 2 },
      { y: 2, rows: 2 },
      { y: 4, rows: 1 },
    ]);
  });
});
