// SPDX-License-Identifier: MPL-2.0

import { type LngLat, plusCodeToLngLat } from "./geo";

/** Why a text isn't a position; the names are keys of the `mapGoTo` texts. */
export type PositionError = "unreadable" | "shortPlusCode" | "outOfRange";

export type ParsedPosition =
  | { position: LngLat; error?: undefined }
  | { position?: undefined; error: PositionError };

type Coordinate = { degrees: number; axis?: "lat" | "lon" };

const NUMBER = String.raw`(\d+(?:\.\d+)?)`;
// 47.3769 or 47° 22' 36.8"
const ANGLE = String.raw`${NUMBER}\s*°?(?:\s*${NUMBER}\s*'(?:\s*${NUMBER}\s*")?)?`;
const SEPARATOR = String.raw`(?:\s*[,;]\s*|\s+|(?<=[NSEW]))`;
const SIGN_FIRST = String.raw`([+-]?)${ANGLE}`;
const LETTER_FIRST = String.raw`([NSEW])\s*${ANGLE}`;
const LETTER_LAST = String.raw`${ANGLE}\s*([NSEW])`;
const SIGNED_PAIR = new RegExp(`^${SIGN_FIRST}${SEPARATOR}${SIGN_FIRST}$`);
const LETTER_FIRST_PAIR = new RegExp(`^${LETTER_FIRST}${SEPARATOR}${LETTER_FIRST}$`, "i");
const LETTER_LAST_PAIR = new RegExp(`^${LETTER_LAST}${SEPARATOR}${LETTER_LAST}$`, "i");

function toCoordinate(
  signOrLetter = "",
  degrees = "",
  minutes = "0",
  seconds = "0",
): Coordinate | undefined {
  if (Number(minutes) >= 60 || Number(seconds) >= 60) {
    return undefined;
  }
  const size = Number(degrees) + Number(minutes) / 60 + Number(seconds) / 3600;
  const mark = signOrLetter.toUpperCase();
  return {
    degrees: ["-", "S", "W"].includes(mark) ? -size : size,
    axis: /[NS]/.test(mark) ? "lat" : /[EW]/.test(mark) ? "lon" : undefined,
  };
}

/** Both coordinates of a pair as written, whichever way it marks north, south, east and west. */
function matchPair(text: string): (Coordinate | undefined)[] {
  const markFirst = SIGNED_PAIR.exec(text) ?? LETTER_FIRST_PAIR.exec(text);
  if (markFirst) {
    const [, a, b, c, d, e, f, g, h] = markFirst;
    return [toCoordinate(a, b, c, d), toCoordinate(e, f, g, h)];
  }
  const [, a, b, c, d, e, f, g, h] = LETTER_LAST_PAIR.exec(text) ?? [];
  return b == undefined && d == undefined
    ? []
    : [toCoordinate(d, a, b, c), toCoordinate(h, e, f, g)];
}

function parsePair(text: string): ParsedPosition {
  const normalized = text
    .replace(/[−–]/g, "-")
    .replace(/[′’ʹ]/g, "'")
    .replace(/''|[″”ʺ]/g, '"')
    // Decimal commas: 47,3769 8,5417 or 47,3769; 8,5417 or 47,3769, 8,5417
    .replace(/^([+-]?\d+),(\d+)(\s*;\s*|,?\s+)([+-]?\d+),(\d+)$/, "$1.$2 $4.$5");
  const [first, second] = matchPair(normalized);
  if (!first || !second || (first.axis != undefined && first.axis === second.axis)) {
    return { error: "unreadable" };
  }
  const [lat, lon] = first.axis === "lon" ? [second, first] : [first, second];
  if (Math.abs(lat.degrees) > 90 || Math.abs(lon.degrees) > 180) {
    return { error: "outOfRange" };
  }
  return { position: [lon.degrees, lat.degrees] };
}

/** The part of a map link or `geo:` address that names its place, or undefined for other text. */
function placeInLink(text: string): string | undefined {
  if (/^geo:/i.test(text)) {
    return /^geo:([^;?]+)/i.exec(text)?.[1]?.split(",").slice(0, 2).join(",") ?? "";
  }
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) {
    return undefined;
  }
  const url = new URL(text);
  // The pin of a place comes before the view around it
  const pin = /!3d(-?[\d.]+)!4d(-?[\d.]+)/.exec(url.pathname);
  if (pin) {
    return `${pin[1]},${pin[2]}`;
  }
  const query = url.searchParams.get("query") ?? url.searchParams.get("q");
  const view = /@(-?[\d.]+),(-?[\d.]+)/.exec(url.pathname);
  return query ?? (view ? `${view[1]},${view[2]}` : "");
}

/** Reads coordinates (latitude first), a full plus code, or a map link holding either. */
export function parsePosition(text: string): ParsedPosition {
  const trimmed = text.trim();
  const place = (placeInLink(trimmed) ?? trimmed).trim();
  // Google Maps copies plus codes with the town behind them
  const code = /^([2-9CFGHJMPQRVWX0]{2,8}\+[2-9CFGHJMPQRVWX]*)(?:[\s,]|$)/i.exec(place)?.[1];
  if (code) {
    const position = plusCodeToLngLat(code);
    return position ? { position } : { error: "shortPlusCode" };
  }
  return parsePair(place);
}
