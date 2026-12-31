// SPDX-License-Identifier: MPL-2.0

import type { Renderer } from "../Renderer";
import { Float32MultiArray } from "../ros";
import { resolveGridMapLayers } from "../settingsNodes/topics";
import { decodeGridMapLayer, GridMapRenderable, type GridMapUserData } from "./GridMaps";

const sizeX = 3; // matrix rows, along -x
const sizeY = 2; // matrix columns, along -y
// Logical cell (i, j) holds 10 * i + j
const cell = (i: number, j: number) => 10 * i + j;
// Unwrapped output, x fastest, growing along +x and +y: tx = sizeX - 1 - i, ty = sizeY - 1 - j
const expected = [21, 11, 1, 20, 10, 0];

/** A layer stored in a circular buffer starting at (startX, startY). */
function layer({
  rowMajor,
  startX,
  startY,
}: {
  rowMajor: boolean;
  startX: number;
  startY: number;
}): Float32MultiArray {
  const data: number[] = [];
  const logical = (b: number, start: number, size: number) => (b - start + size) % size;
  if (rowMajor) {
    for (let bi = 0; bi < sizeX; bi++) {
      for (let bj = 0; bj < sizeY; bj++) {
        data.push(cell(logical(bi, startX, sizeX), logical(bj, startY, sizeY)));
      }
    }
  } else {
    for (let bj = 0; bj < sizeY; bj++) {
      for (let bi = 0; bi < sizeX; bi++) {
        data.push(cell(logical(bi, startX, sizeX), logical(bj, startY, sizeY)));
      }
    }
  }
  const dim = rowMajor
    ? [
        { label: "row_index", size: sizeX, stride: sizeX * sizeY },
        { label: "column_index", size: sizeY, stride: sizeY },
      ]
    : [
        { label: "column_index", size: sizeY, stride: sizeX * sizeY },
        { label: "row_index", size: sizeX, stride: sizeX },
      ];
  return { layout: { dim, data_offset: 0 }, data };
}

describe("decodeGridMapLayer", () => {
  it.each([
    ["column-major", false, 0, 0],
    ["column-major, wrapped", false, 1, 1],
    ["column-major, wrapped x only", false, 2, 0],
    ["row-major", true, 0, 0],
    ["row-major, wrapped", true, 2, 1],
  ])("unwraps %s storage", (_name, rowMajor, startX, startY) => {
    const array = layer({ rowMajor, startX, startY });
    const out = decodeGridMapLayer(array, { sizeX, sizeY }, startX, startY);
    expect(out).toEqual(new Float32Array(expected));
  });

  it("reads the default column-major layout when dims are missing", () => {
    const { data } = layer({ rowMajor: false, startX: 0, startY: 0 });
    const array = { layout: { dim: [], data_offset: 0 }, data };
    const out = decodeGridMapLayer(array, { sizeX, sizeY }, 0, 0);
    expect(out).toEqual(new Float32Array(expected));
  });

  it("honors data_offset", () => {
    const array = layer({ rowMajor: false, startX: 0, startY: 0 });
    array.layout.data_offset = 2;
    array.data = [99, 99, ...array.data];
    const out = decodeGridMapLayer(array, { sizeX, sizeY }, 0, 0);
    expect(out).toEqual(new Float32Array(expected));
  });

  it("rejects a layer with too few values", () => {
    const array = layer({ rowMajor: false, startX: 0, startY: 0 });
    array.data = array.data.slice(1);
    expect(decodeGridMapLayer(array, { sizeX, sizeY }, 0, 0)).toMatch(/expected 6/);
  });

  it.each([1e9, Infinity, NaN])("rejects a map that claims %s cells along x", (claimed) => {
    const array = layer({ rowMajor: false, startX: 0, startY: 0 });
    array.layout.dim = [];
    expect(decodeGridMapLayer(array, { sizeX: claimed, sizeY }, 0, 0)).toMatch(
      /layer has 6 values/,
    );
  });
});

describe("resolveGridMapLayers", () => {
  it("defaults to a layer named elevation for both roles", () => {
    expect(resolveGridMapLayers({}, ["color", "elevation"])).toEqual({
      colorLayer: "elevation",
      elevationLayer: "elevation",
    });
  });

  it("uses no elevation and the first layer without an elevation layer", () => {
    expect(resolveGridMapLayers({}, ["traversability", "variance"])).toEqual({
      colorLayer: "traversability",
      elevationLayer: undefined,
    });
  });

  it("keeps the user's picks, including an explicit none", () => {
    expect(
      resolveGridMapLayers({ colorLayer: "variance", elevationLayer: "" }, [
        "elevation",
        "variance",
      ]),
    ).toEqual({ colorLayer: "variance", elevationLayer: undefined });
  });

  it("colors a flat map by its first layer", () => {
    expect(resolveGridMapLayers({ elevationLayer: "" }, ["height"])).toEqual({
      colorLayer: "height",
      elevationLayer: undefined,
    });
  });
});

describe("GridMapRenderable", () => {
  function setup({ rowMajor }: { rowMajor: boolean }) {
    const [startX, startY] = [2, 1];
    const gridMap = {
      header: { frame_id: "map", stamp: { sec: 0, nsec: 0 } },
      info: {
        resolution: 2,
        length_x: 2 * sizeX,
        length_y: 2 * sizeY,
        pose: { position: { x: 100, y: 10, z: 1 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
      },
      layers: ["cost", "missing"],
      basic_layers: [],
      data: [layer({ rowMajor, startX, startY })],
      outer_start_index: startX,
      inner_start_index: startY,
    };
    const userData = { gridMap, settings: { elevationLayer: undefined } };
    return new GridMapRenderable("/map", {} as Renderer, userData as unknown as GridMapUserData);
  }

  it.each([true, false])("tells the values of every cell (row-major: %s)", (rowMajor) => {
    const renderable = setup({ rowMajor });
    const cells = expected.map((_, index) => renderable.instanceDetails(index)!);
    expect(cells.map(({ cost }) => cost)).toEqual(expected);
    // Its first row and column start at (2, 1) in the message
    expect(cells[5]).toEqual({
      cost: 0,
      row: 2,
      column: 1,
      position: { x: 102, y: 11, z: 1 },
    });
    expect(cells[0]).toMatchObject({ row: 1, column: 0, position: { x: 98, y: 9, z: 1 } });
    expect(renderable.instanceDetails(expected.length)).toBeUndefined();
    expect(renderable.partPose(expected.length)).toBe("gone");
  });
});
