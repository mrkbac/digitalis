// SPDX-License-Identifier: MPL-2.0

import { loadBz2Decompress } from "./index";

const TEXT = "hello hello hello hello bz2";
// Python bz2.compress(TEXT)
const PACKED = fromBase64(
  "QlpoOTFBWSZTWSqTzrAAAAaZgEAAEAASRIAQIAAgqoGyhDAiF5DevQovxdyRThQkCqTzrAA=",
);
// Python bz2.compress of the lines "line 0" to "line 99", 2,500 times: three blocks of full size
const PACKED_LINES = fromBase64(
  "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",
);

function fromBase64(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "base64"));
}

describe("loadBz2Decompress", () => {
  it("decompresses data of several full blocks and returns independent buffers", async () => {
    const decompress = await loadBz2Decompress();
    const lines = Array.from({ length: 100 }, (_, i) => `line ${i}\n`).join("");
    const expected = lines.repeat(2500);
    const first = decompress(PACKED, TEXT.length);
    const second = decompress(PACKED_LINES, expected.length);
    expect(new TextDecoder().decode(second) === expected).toBe(true);
    expect(new TextDecoder().decode(first)).toBe(TEXT);
  });

  it("throws on corrupt input or a too-small output size, and keeps working after", async () => {
    const decompress = await loadBz2Decompress();
    const corrupt = PACKED.slice();
    corrupt[corrupt.length - 6]! ^= 0xff; // in the checksum at the end
    for (const [input, size] of [
      [PACKED.subarray(0, PACKED.length / 2), TEXT.length],
      [corrupt, TEXT.length],
      [PACKED, TEXT.length - 1],
    ] as const) {
      expect(() => decompress(input, size)).toThrow("bz2: decompression failed");
    }
    expect(new TextDecoder().decode(decompress(PACKED, TEXT.length))).toBe(TEXT);
  });
});
