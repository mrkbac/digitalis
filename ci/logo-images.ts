// SPDX-License-Identifier: MPL-2.0

// Writes every image of the app's logo from the one shape in logoMark.ts, so they never differ:
// the browser tab, the installed app, Android, the files it opens, and the shortcuts on its icon.
// Do not edit the images; change the shape or this script, then run:
//
//   pnpm logo-images
//
// The Chrome extension has a mark of its own (chrome-extension/icons/icon.svg).

import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { LOGO_MARK } from "../packages/suite-base/src/components/logoMark.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const PUBLIC = path.join(ROOT, "packages/suite-web/public");
const BACKGROUND = "#171A1A";

// Bounds of the shape in logoMark.ts
const MARK = { centerX: 42, centerY: 40, size: 66 };
const svg = (size: number, content: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">${content}</svg>`;

/**
 * The mark, with its bounds centered and then moved right by `shift` of its size. The D's corners on
 * the left reach further out than its round side, so without that it looks too far left.
 */
function mark(center: number, size: number, shift: number): string {
  const { color, viewBox, shape, signal, gaps } = LOGO_MARK;
  const x = +(center + shift * size).toFixed(2);
  return `<defs><mask id="cuts" maskUnits="userSpaceOnUse" x="0" y="0" width="${viewBox}" height="${viewBox}" stroke="black" fill="none"><rect width="${viewBox}" height="${viewBox}" fill="white" stroke="none"/><path d="${signal.d}" stroke-width="${signal.strokeWidth}" stroke-linejoin="round"/><path d="${gaps.d}" stroke-width="${gaps.strokeWidth}"/></mask></defs><g transform="translate(${x} ${center}) scale(${+(size / MARK.size).toFixed(4)}) translate(${-MARK.centerX} ${-MARK.centerY})"><path fill="${color}" d="${shape}" mask="url(#cuts)"/></g>`;
}

const APP_ICON = svg(
  96,
  `<rect width="96" height="96" rx="22" fill="${BACKGROUND}"/>${mark(48, 62, 0.035)}`,
);

// Android cuts this one to its own shape, often a circle, whose edge comes closer to the corners on
// the left. All of the mark has to stay within 40% of the center.
const MASKABLE_ICON = svg(
  96,
  `<rect width="96" height="96" fill="${BACKGROUND}"/>${mark(48, 50.16, 0.064)}`,
);

/** A page with a folded corner, the app's icon and the file type. */
const fileIcon = (label: string) =>
  svg(
    256,
    `<path d="M38 6H152L218 72V240H38Z" fill="#fff" stroke="#c9c9cd" stroke-width="2" stroke-linejoin="round"/><path d="M152 6V72H218Z" fill="#e6e6ea" stroke="#c9c9cd" stroke-width="2" stroke-linejoin="round"/><svg x="80" y="84" width="96" height="96" viewBox="0 0 96 96">${APP_ICON}</svg><text x="128" y="221" text-anchor="middle" font-family="Digitalis Sans" font-weight="500" font-size="32" fill="#5c5c63">${label}</text>`,
  );

/** A shortcut of the installed app's icon: a Lucide icon in the logo's colors. */
async function shortcutIcon(name: string): Promise<string> {
  const file = path.join(
    ROOT,
    `packages/theme/node_modules/lucide-react/dist/esm/icons/${name}.mjs`,
  );
  const { __iconData } = (await import(file)) as {
    __iconData: { node: [tag: string, attributes: Record<string, string>][] };
  };
  const shapes = __iconData.node.map(([tag, { key: _key, ...attributes }]) => {
    const text = Object.entries(attributes).map(([attribute, value]) => `${attribute}="${value}"`);
    return `<${tag} ${text.join(" ")}/>`;
  });
  return svg(
    48,
    `<circle cx="24" cy="24" r="24" fill="${BACKGROUND}"/><g transform="translate(12 12)" fill="none" stroke="${LOGO_MARK.color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${shapes.join("")}</g>`,
  );
}

/** An .ico file, which holds the PNG images as they are. */
function icoFile(images: { size: number; png: Buffer }[]): Buffer {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  for (const [index, { size, png }] of images.entries()) {
    const at = 6 + 16 * index;
    // 0 stands for 256
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  }
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

const browser = await chromium.launch();
const page = await browser.newPage();
const font = readFileSync(
  path.join(ROOT, "packages/suite-base/src/styles/assets/DigitalisSans.woff2"),
  "base64",
);

async function render(image: string, size: number): Promise<Buffer> {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>@font-face{font-family:Digitalis Sans;font-weight:400 600;src:url(data:font/woff2;base64,${font})}body{margin:0}body>svg{display:block}</style>${image}`,
  );
  await page.evaluate(async () => await document.fonts.load("500 32px 'Digitalis Sans'"));
  return await page.screenshot({ omitBackground: true });
}

const images: [name: string, image: string, size: number][] = [
  ["favicon-16x16", APP_ICON, 16],
  ["favicon-32x32", APP_ICON, 32],
  ["apple-touch-icon", APP_ICON, 180],
  ["trace-icon-192", APP_ICON, 192],
  ["trace-icon-512", APP_ICON, 512],
  ["maskable-icon-512", MASKABLE_ICON, 512],
  ["file-icon-mcap", fileIcon("MCAP"), 256],
  ["file-icon-bag", fileIcon("BAG"), 256],
  ["file-icon-foxe", fileIcon("FOXE"), 256],
  ["shortcut-connect", await shortcutIcon("bot"), 192],
  ["shortcut-file", await shortcutIcon("folder-open"), 192],
  ["shortcut-last", await shortcutIcon("rotate-ccw-clock"), 192],
];
for (const [name, image, size] of images) {
  writeFileSync(path.join(PUBLIC, `${name}.png`), await render(image, size));
}
const favicons: { size: number; png: Buffer }[] = [];
for (const size of [16, 32, 48, 256]) {
  favicons.push({ size, png: await render(APP_ICON, size) });
}
writeFileSync(path.join(PUBLIC, "favicon.ico"), icoFile(favicons));
await browser.close();
