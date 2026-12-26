// SPDX-License-Identifier: MPL-2.0

import * as geotiff from "geotiff";
import { deflateSync } from "node:zlib";

import {
  completeJpeg,
  decodeJpegNatively,
  decodeLzw,
  hasExif,
  inflateNatively,
  registerFastDecoders,
  undoPredictor8,
} from "./decoders";

vi.mock("geotiff", async (importOriginal) => {
  const original = await importOriginal<typeof geotiff>();
  return { ...original, addDecoder: vi.fn(), getDecoder: vi.fn(original.getDecoder) };
});

/** TIFF 6.0's LZW compression, section 13. */
function encodeLzw(data: Uint8Array): Uint8Array {
  const bits: string[] = [];
  let table = new Map<string, number>();
  let width = 9;
  const reset = () => {
    table = new Map(Array.from({ length: 256 }, (_unused, i) => [String.fromCharCode(i), i]));
    bits.push((256).toString(2).padStart(width, "0"));
    width = 9;
  };
  const write = (text: string) => bits.push(table.get(text)!.toString(2).padStart(width, "0"));
  reset();
  let text = "";
  for (const byte of data) {
    const char = String.fromCharCode(byte);
    if (table.has(text + char)) {
      text += char;
      continue;
    }
    write(text);
    // 256 and 257 aren't in the table, but take a code each
    const code = table.size + 2;
    table.set(text + char, code);
    width = code >= 2047 ? 12 : code >= 1023 ? 11 : code >= 511 ? 10 : 9;
    if (code === 4094) {
      reset();
    }
    text = char;
  }
  write(text);
  bits.push((257).toString(2).padStart(width, "0"));
  const joined = bits.join("");
  return Uint8Array.from({ length: Math.ceil(joined.length / 8) }, (_unused, i) =>
    parseInt(joined.slice(i * 8, i * 8 + 8).padEnd(8, "0"), 2),
  );
}

describe("decodeLzw", () => {
  it("decodes a strip written by GDAL", () => {
    const data = Buffer.from(
      "gAAAIEBIQAQNAYSBgIAwGBAMCQDBoCCAJAgBgUEg0IhUMh0QAYHBALCAABIUBQCCYPBoNB4TAQKCgJAAQBYIkUkk0olUsl0wBQOB4SAAHCAECIJAYWCgUCwDBIRAgQA4ACQPoVEo1IpVMp1QCIVCwCA4OAALAIQBQGAgEAwKCABBYABwHAQWsVks1otVst1wAIFAwJBwVA4SBAACINBYLBoRAAICQHCoOBIGwWEw2IxWMx2Qh4NCAVAoOAQPA4BCgSCQUAIHB4CBwFCoQBoM0Wk02o1Ws12wCYUAAFBgVBIWBwIAgCAQEBAOCwJCoMAoACnB4fF4/J5fN59PAgHBgTAoQAwVB4LBIJBYPCoGCAFCYMA4EAfh8fl8/p9ft94FAWBwJgGBgAAaAoLAkCAIAkCwCgaAAGAGCYHAXAEBQJA0EQVBkHMeCQKgGBQJgOCgGAMAQAAAAQDAYCgDgmBQBgqCQIxBEUSRNFEVRZFwAgEAoFAiAYHAICYGgSA4DgSBoJgIBwBgiBQCgFH8gyHIsjyTJcmucBIGAiAIFAqBYBgoCAHAcCAKAGBYKgUAIIgYBIES/MMxzLM80zXNoHggCYAgQCICgkBQCAACoKgAAgFAkAoIgQAIJghP1AUFQlDURRVGQaAABgQB4AgYAQIgWA4CgKA4FgiAQGACB4EAGAALU9UFRVJU1UVVVgDAOBQHgsBAJgSAIJAcBgGAcCQAgSCYEAsB4FAPXtf2DYdi2PZNlyYBwIgsAwHgGCAEAECoJgmCoBAQCABgeAwLAiBwG27b9w3Hctz3TdYKAqAIDAaCwFAAB4EgKAYBgKBIHgABQLAaAwAgrfl/YBgWCYNhGFUWAoEAaCgDAiA4LAgBgFAUBgIAsA4IgMCgGgQAoCY5j2QZFkmTZRlQFgYB4KAIBoAgcAwAAmCIIgmAADAcAIGgICgHgZnee5/oOh6Lo+k2UCYLAIBYKAQCoGgOAYAgCkIGgqBAKAWAgLAmCWt67r+w7HsuzgqgIA==",
      "base64",
    );
    const expected = Array.from(
      { length: 800 },
      (_unused, i) => ((i % 40) ** 2 + Math.floor(i / 40) * 7) % 23,
    );
    expect([...decodeLzw(data, 800)]).toEqual(expected);
  });

  it.each([
    ["noise", (i: number) => (Math.imul(i, 2654435761) >>> 13) & 255],
    ["repeated values", (i: number) => Math.floor(i / 5000)],
    ["a pattern", (i: number) => (i * i) % 251],
  ])("decodes long data of %s, with all code widths", (_name, value) => {
    const data = Uint8Array.from({ length: 60_000 }, (_unused, i) => value(i));
    const encoded = encodeLzw(data);
    expect(Buffer.compare(decodeLzw(encoded, data.length), data)).toBe(0);
    expect(Buffer.compare(decodeLzw(encoded, 10), data)).toBe(0); // size not known
  });

  it("rejects damaged data", () => {
    // A code that isn't in the table yet: 256, then 300
    expect(() => decodeLzw(Uint8Array.of(0x80, 0x4b, 0x00), 10)).toThrow("Damaged LZW data");
  });
});

describe("inflateNatively", () => {
  it("inflates data of any length", async () => {
    const data = Uint8Array.from({ length: 200_000 }, (_unused, i) => (i * i) % 251);
    const compressed = new Uint8Array(deflateSync(data));
    expect(Buffer.compare(await inflateNatively(compressed, data.length), data)).toBe(0);
    expect(Buffer.compare(await inflateNatively(compressed, 10), data)).toBe(0);
  });

  it("rejects damaged data", async () => {
    await expect(inflateNatively(Uint8Array.of(1, 2, 3, 4), 10)).rejects.toThrow();
  });
});

describe("undoPredictor8", () => {
  it("adds up the changes in each row", () => {
    const gray = Uint8Array.of(10, 5, 250, 1, 1, 1);
    undoPredictor8(gray, 3, 1);
    expect([...gray]).toEqual([10, 15, 9, 1, 2, 3]);
    const rgb = Uint8Array.of(1, 2, 3, 1, 1, 255, 1, 1, 1);
    undoPredictor8(rgb, 9, 3);
    expect([...rgb]).toEqual([1, 2, 3, 2, 3, 2, 3, 4, 3]);
    const rgba = Uint8Array.of(1, 2, 3, 4, 1, 1, 1, 255);
    undoPredictor8(rgba, 8, 4);
    expect([...rgba]).toEqual([1, 2, 3, 4, 2, 3, 4, 3]);
  });
});

describe("completeJpeg", () => {
  it("puts the color space and the shared tables before the image data", () => {
    const data = Uint8Array.of(0xff, 0xd8, 1, 2, 0xff, 0xd9);
    const tables = Uint8Array.of(0xff, 0xd8, 7, 8, 9, 0xff, 0xd9);
    const bytes = completeJpeg(data, tables, "ycbcr").flatMap((part) => [...part]);
    expect(bytes.slice(0, 4)).toEqual([0xff, 0xd8, 0xff, 0xee]);
    expect(String.fromCharCode(...bytes.slice(6, 11))).toBe("Adobe");
    expect(bytes[17]).toBe(1); // YCbCr
    expect(bytes.slice(18)).toEqual([7, 8, 9, 1, 2, 0xff, 0xd9]);
    const [, adobe] = completeJpeg(data, undefined, "rgb");
    expect(adobe!.at(-1)).toBe(0); // RGB
  });
});

describe("hasExif", () => {
  // JFIF header, optional EXIF data, start of the pixels
  const jpeg = (...exif: number[]) =>
    Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, ...exif, 0xff, 0xda, 0, 2, 0xff, 0xe1, 0, 2);
  const EXIF = [0xff, 0xff, 0xe1, 0, 4, 9, 9];

  it("looks only before the pixels", () => {
    expect(hasExif(jpeg())).toBe(false);
    expect(hasExif(jpeg(...EXIF))).toBe(true);
  });

  it("leaves such files to the decoder that ignores the orientation", async () => {
    const plain = jpeg();
    const withExif = jpeg(...EXIF);
    await expect(decodeJpegNatively(withExif.buffer, undefined, "rgb")).rejects.toThrow("EXIF");
    await expect(decodeJpegNatively(plain.buffer, withExif, "rgb")).rejects.toThrow("EXIF");
  });
});

describe("registerFastDecoders", () => {
  it("keeps working when a decoder can't be loaded, and tries again", async () => {
    const LZW = 5;
    const DEFLATE = [8, 32946];
    const registered = () => vi.mocked(geotiff.addDecoder).mock.calls.map(([codes]) => codes);
    vi.mocked(geotiff.getDecoder).mockRejectedValueOnce(new Error("offline"));

    await registerFastDecoders();
    expect(registered()).toEqual([LZW]);
    await registerFastDecoders();
    expect(registered()).toEqual([LZW, LZW, DEFLATE]);
    await registerFastDecoders();
    expect(registered()).toHaveLength(3);
  });
});
