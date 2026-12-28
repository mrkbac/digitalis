// SPDX-License-Identifier: MPL-2.0

import { ByteReader } from "./ByteReader";
import { openTiff, type TiffFile } from "./TiffFile";

type BlockEntry = { offset: number; size: number };

export type TestImage = {
  width: number;
  height: number;
  /** Value of a sample. */
  sample: (x: number, y: number, band: number) => number;
  bands?: number;
  bits?: 8 | 16 | 32;
  isFloat?: boolean;
  /** Tiled if set, else strips of `rowsPerStrip` rows. */
  tileSize?: number;
  rowsPerStrip?: number;
  isPlanar?: boolean;
  photometric?: number;
  /** Palette: all reds, then all greens, then all blues (16 bits each). */
  colorMap?: number[];
  /** What bands after the colors mean, 1: alpha that the colors are multiplied with. */
  extraSamples?: number[];
  noData?: string;
  compression?: number;
  /** 2: samples are stored as the change to the pixel before (the caller writes them that way). */
  predictor?: number;
  compress?: (data: Uint8Array) => Uint8Array;
  isOverview?: boolean;
  /** Change the index entry of a strip or tile. */
  indexEntry?: (entry: BlockEntry, index: number) => BlockEntry;
};

type Tag = { id: number; type: 2 | 3 | 4 | 12; values: number[] };

const TYPE_BYTES = { 2: 1, 3: 2, 4: 4, 12: 8 };

/** Write a GeoTIFF: EPSG code, position of the upper left corner and pixel size. */
export function writeTiff(
  images: TestImage[],
  geo: { epsg: number; x: number; y: number; pixelSize: number; littleEndian?: boolean },
): ArrayBuffer {
  const { littleEndian = true } = geo;
  const chunks: Uint8Array[] = [new Uint8Array(8)];
  let size = 8;
  const append = (data: Uint8Array) => {
    const at = size;
    const padded = new Uint8Array(data.length + (data.length % 2));
    padded.set(data);
    chunks.push(padded);
    size += padded.length;
    return at;
  };
  const encode = ({ type, values }: Pick<Tag, "type" | "values">) => {
    const view = new DataView(new ArrayBuffer(values.length * TYPE_BYTES[type]));
    values.forEach((value, i) => {
      if (type === 2) {
        view.setUint8(i, value);
      } else if (type === 3) {
        view.setUint16(i * 2, value, littleEndian);
      } else if (type === 4) {
        view.setUint32(i * 4, value, littleEndian);
      } else {
        view.setFloat64(i * 8, value, littleEndian);
      }
    });
    return new Uint8Array(view.buffer);
  };

  const pointers: { chunk: number; at: number }[] = [{ chunk: 0, at: 4 }];
  const directories: number[] = [];
  images.forEach((image, index) => {
    const { width, height, sample, bands = 1, bits = 8, tileSize, isPlanar = false } = image;
    const blockWidth = tileSize ?? width;
    const blockHeight = tileSize ?? image.rowsPerStrip ?? 1;
    const offsets: number[] = [];
    const sizes: number[] = [];
    for (let plane = 0; plane < (isPlanar ? bands : 1); plane++) {
      for (let y0 = 0; y0 < height; y0 += blockHeight) {
        for (let x0 = 0; x0 < width; x0 += blockWidth) {
          const rows = tileSize ?? Math.min(blockHeight, height - y0);
          const samples = isPlanar ? 1 : bands;
          const view = new DataView(new ArrayBuffer(blockWidth * rows * samples * (bits / 8)));
          let at = 0;
          for (let y = y0; y < y0 + rows; y++) {
            for (let x = x0; x < x0 + blockWidth; x++) {
              for (let band = 0; band < samples; band++, at += bits / 8) {
                const value = x < width && y < height ? sample(x, y, isPlanar ? plane : band) : 0;
                if (bits === 8) {
                  view.setUint8(at, value);
                } else if (bits === 16) {
                  view.setUint16(at, value, littleEndian);
                } else if (image.isFloat === true) {
                  view.setFloat32(at, value, littleEndian);
                } else {
                  view.setUint32(at, value, littleEndian);
                }
              }
            }
          }
          const raw = new Uint8Array(view.buffer);
          const data = image.compress?.(raw) ?? raw;
          const entry = { offset: append(data), size: data.length };
          const { offset, size: bytes } = image.indexEntry?.(entry, offsets.length) ?? entry;
          offsets.push(offset);
          sizes.push(bytes);
        }
      }
    }
    const tags: Tag[] = [
      { id: 254, type: 4, values: [image.isOverview === true ? 1 : 0] },
      { id: 256, type: 4, values: [width] },
      { id: 257, type: 4, values: [height] },
      { id: 258, type: 3, values: Array.from({ length: bands }, () => bits) },
      { id: 259, type: 3, values: [image.compression ?? 1] },
      { id: 262, type: 3, values: [image.photometric ?? (bands >= 3 ? 2 : 1)] },
      ...(tileSize == undefined ? [{ id: 273, type: 4 as const, values: offsets }] : []),
      { id: 277, type: 3, values: [bands] },
      ...(tileSize == undefined
        ? [
            { id: 278, type: 4 as const, values: [blockHeight] },
            { id: 279, type: 4 as const, values: sizes },
          ]
        : []),
      { id: 284, type: 3, values: [isPlanar ? 2 : 1] },
      ...(image.predictor != undefined
        ? [{ id: 317, type: 3 as const, values: [image.predictor] }]
        : []),
      ...(image.colorMap ? [{ id: 320, type: 3 as const, values: image.colorMap }] : []),
      ...(tileSize == undefined
        ? []
        : [
            { id: 322, type: 3 as const, values: [tileSize] },
            { id: 323, type: 3 as const, values: [tileSize] },
            { id: 324, type: 4 as const, values: offsets },
            { id: 325, type: 4 as const, values: sizes },
          ]),
      ...(image.extraSamples ? [{ id: 338, type: 3 as const, values: image.extraSamples }] : []),
      {
        id: 339,
        type: 3,
        values: Array.from({ length: bands }, () => (image.isFloat === true ? 3 : 1)),
      },
    ];
    if (index === 0) {
      const isGeographic = geo.epsg >= 4000 && geo.epsg < 5000;
      tags.push(
        { id: 33550, type: 12, values: [geo.pixelSize, geo.pixelSize, 0] },
        { id: 33922, type: 12, values: [0, 0, 0, geo.x, geo.y, 0] },
        {
          id: 34735,
          type: 3,
          // Header; model type; the CRS
          values: [1, 1, 0, 2, 1024, 0, 1, isGeographic ? 2 : 1].concat([
            isGeographic ? 2048 : 3072,
            0,
            1,
            geo.epsg,
          ]),
        },
      );
      if (image.noData != undefined) {
        const values = Array.from(`${image.noData}\0`, (c) => c.charCodeAt(0));
        tags.push({ id: 42113, type: 2, values });
      }
    }

    const directory = new DataView(new ArrayBuffer(2 + tags.length * 12 + 4));
    directory.setUint16(0, tags.length, littleEndian);
    tags.forEach((tag, i) => {
      const at = 2 + i * 12;
      directory.setUint16(at, tag.id, littleEndian);
      directory.setUint16(at + 2, tag.type, littleEndian);
      directory.setUint32(at + 4, tag.values.length, littleEndian);
      const data = encode(tag);
      if (data.length <= 4) {
        new Uint8Array(directory.buffer).set(data, at + 8);
      } else {
        directory.setUint32(at + 8, append(data), littleEndian);
      }
    });
    directories.push(append(new Uint8Array(directory.buffer)));
    pointers.push({ chunk: chunks.length - 1, at: 2 + tags.length * 12 });
  });

  directories.forEach((offset, i) => {
    const { chunk, at } = pointers[i]!;
    new DataView(chunks[chunk]!.buffer).setUint32(at, offset, littleEndian);
  });
  const header = new DataView(chunks[0]!.buffer);
  header.setUint16(0, littleEndian ? 0x4949 : 0x4d4d);
  header.setUint16(2, 42, littleEndian);
  const file = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    file.set(chunk, at);
    at += chunk.length;
  }
  return file.buffer;
}

/** Open a file in memory. `readBytes` counts what is read after the header. */
export async function openTestTiff(
  data: ArrayBuffer,
  onRead?: (offset: number, length: number) => void,
): Promise<{ file: TiffFile; stats: { readBytes: number } }> {
  const stats = { readBytes: 0 };
  const client = {
    url: "test.tif",
    request: async (init?: { headers?: Record<string, string> }) => {
      const [, start, end] = /bytes=(\d+)-(\d+)/.exec(init!.headers!.Range!)!;
      const part = data.slice(Number(start), Number(end) + 1);
      const range = `bytes ${start}-${Number(start) + part.byteLength - 1}/${data.byteLength}`;
      return {
        ok: true,
        status: 206,
        getHeader: (name: string) => (name.toLowerCase() === "content-range" ? range : undefined),
        getData: async () => part,
      };
    },
  };
  const reader = new ByteReader(async (offset, length) => {
    onRead?.(offset, length);
    stats.readBytes += length;
    return data.slice(offset, offset + length);
  });
  const file = await openTiff(client, reader);
  return { file, stats };
}
