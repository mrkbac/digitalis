// SPDX-License-Identifier: MPL-2.0

import fs from "node:fs";
import path from "node:path";

const PUBLIC = path.resolve(import.meta.dirname, "../public");
const PICTURES = path.resolve(import.meta.dirname, "../../../resources");

type Screenshot = { src: string; sizes: string; type: string; form_factor: "wide" | "narrow" };

const { screenshots } = JSON.parse(
  fs.readFileSync(path.join(PUBLIC, "manifest.webmanifest"), "utf8"),
) as { screenshots: Screenshot[] };

/** Width and height of a JPEG, from its first start-of-frame marker. */
function jpegSize(file: Buffer): [width: number, height: number] {
  for (let at = 2; at < file.length; at += 2 + file.readUInt16BE(at + 2)) {
    const marker = file.readUInt8(at + 1);
    if (marker >= 0xc0 && marker <= 0xc2) {
      return [file.readUInt16BE(at + 7), file.readUInt16BE(at + 5)];
    }
  }
  throw new Error("Not a JPEG");
}

// Chrome shows its plain install dialog when a picture breaks a rule:
// https://web.dev/articles/web-apps/richer-install-ui
it("follows the browser's rules for pictures in the install dialog", () => {
  expect(new Set(screenshots.map((shot) => shot.form_factor))).toEqual(new Set(["wide", "narrow"]));
  expect(screenshots.length).toBeLessThanOrEqual(8);
  const ratios = new Map<string, number>();
  for (const { src, sizes, type, form_factor } of screenshots) {
    const [width, height] = jpegSize(fs.readFileSync(path.join(PICTURES, src)));
    const ratio = width / height;
    // The names that the build copies and the VS Code extension leaves out
    expect(src).toMatch(/^install-.*\.jpg$/);
    expect(type).toBe("image/jpeg");
    expect(sizes).toBe(`${width}x${height}`);
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(320);
    expect(Math.max(width, height)).toBeLessThanOrEqual(3840);
    expect(Math.max(ratio, 1 / ratio)).toBeLessThanOrEqual(2.3);
    expect(ratios.get(form_factor) ?? ratio).toBeCloseTo(ratio);
    ratios.set(form_factor, ratio);
  }
});
