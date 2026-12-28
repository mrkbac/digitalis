// SPDX-License-Identifier: MPL-2.0

/** Color math for drawings and theme values. In CSS, use `color-mix()` on the theme's variables. */

type Rgba = { r: number; g: number; b: number; a: number };

function parse(color: string): Rgba {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(color)?.[1];
  if (hex != undefined && [3, 4, 6, 8].includes(hex.length)) {
    const full = hex.length <= 4 ? hex.replace(/./g, "$&$&") : hex;
    const channel = (i: number) => parseInt(full.slice(i, i + 2), 16);
    return {
      r: channel(0),
      g: channel(2),
      b: channel(4),
      a: full.length === 8 ? channel(6) / 255 : 1,
    };
  }
  const parts = /^rgba?\(([^)]+)\)$/i
    .exec(color)?.[1]
    ?.split(/[\s,/]+/)
    .filter(Boolean);
  if (parts != undefined && parts.length >= 3) {
    const [r, g, b, a] = parts.map((part) =>
      part.endsWith("%") ? parseFloat(part) / 100 : parseFloat(part),
    );
    return { r: r!, g: g!, b: b!, a: a ?? 1 };
  }
  throw new Error(`Unsupported color "${color}": use #rgb, #rrggbb, #rrggbbaa, rgb() or rgba()`);
}

function format({ r, g, b, a }: Rgba): string {
  const rgb = [r, g, b].map(Math.trunc).join(", ");
  return a === 1 ? `rgb(${rgb})` : `rgba(${rgb}, ${a})`;
}

/** `color` with the given opacity, from 0 to 1. */
export function alpha(color: string, opacity: number): string {
  const { r, g, b } = parse(color);
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

/** `color` mixed with black: 0 leaves it as it is, 1 is black. */
export function darken(color: string, amount: number): string {
  const { r, g, b, a } = parse(color);
  const keep = 1 - amount;
  return format({ r: r * keep, g: g * keep, b: b * keep, a });
}

/** `color` mixed with white: 0 leaves it as it is, 1 is white. */
export function lighten(color: string, amount: number): string {
  const { r, g, b, a } = parse(color);
  const up = (channel: number) => channel + (255 - channel) * amount;
  return format({ r: up(r), g: up(g), b: up(b), a });
}

function luminance(color: string): number {
  const { r, g, b } = parse(color);
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return Number((0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)).toFixed(3));
}

/** Contrast as in WCAG 2, from 1 to 21. */
export function getContrastRatio(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Black or white, whichever is readable on `background`; white from a contrast of 3 up. */
export function getContrastText(background: string): string {
  return getContrastRatio(background, "#fff") >= 3 ? "#fff" : "rgba(0, 0, 0, 0.87)";
}
