// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// Draws every built-in panel's catalog thumbnail from one design language, so they read as a set.
//
//   node ci/panel-thumbnails.ts [PanelDir ...]
//
// Design language:
// - 280x200, black canvas, content inset 16px. One idea per thumbnail: the panel's signature view,
//   drawn large. No photos, no screenshots, no readable text.
// - Text is a rounded bar (6px tall). Tones: LABEL (keys, headers), BODY (values), STRONG (titles).
// - Chrome uses the dark theme's grays: SURFACE for cards/rows, LINE for dividers and grids.
// - Data uses the plot series colors (S.*) and the theme's status colors (OK/WARN/ERR), at most three
//   hues per thumbnail. Strokes are 2.5px with round caps. Gradients only where the panel has one.
// - Add a new panel by adding a function to THUMBNAILS keyed by its folder under panels/.

import { chromium } from "@playwright/test";
import path from "node:path";

const W = 280;
const H = 200;
const BG = "#000";
const SURFACE = "#18191e";
const RAISED = "#26272d";
const LINE = "#2c2d34";
const LABEL = "#474852";
const BODY = "#8b8c97";
const STRONG = "#d6d8e0";
// Plot series colors (util/plotColors.ts) and theme status colors (packages/theme palette).
const S = {
  blue: "#4e98e2",
  orange: "#f5774d",
  yellow: "#f7df71",
  green: "#5cd6a9",
  cyan: "#61cbff",
  purple: "#a395e2",
};
const OK = "#4ade80";
const WARN = "#f0b429";
const ERR = "#f2556f";

const bar = (x: number, y: number, w: number, fill = BODY, h = 6) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${fill}"/>`;
const rect = (x: number, y: number, w: number, h: number, fill = SURFACE, rx = 6) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`;
const box = (x: number, y: number, w: number, h: number, stroke: string, sw = 2.5, rx = 3) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="none" stroke="${stroke}" stroke-width="${sw}"/>`;
const hline = (y: number, x1 = 0, x2 = W, stroke = LINE) =>
  `<path d="M${x1} ${y}H${x2}" stroke="${stroke}" stroke-width="1"/>`;
const vline = (x: number, y1 = 0, y2 = H, stroke = LINE) =>
  `<path d="M${x} ${y1}V${y2}" stroke="${stroke}" stroke-width="1"/>`;
const dot = (cx: number, cy: number, r: number, fill: string) =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>`;
const stroke = (d: string, color: string, sw = 2.5, extra = "") =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
const poly = (pts: [number, number][]) => `M${pts.map(([x, y]) => `${x} ${y}`).join("L")}`;
/** A smooth-ish series: x from x0 step dx, y values given. */
const series = (x0: number, dx: number, ys: number[]) => poly(ys.map((y, i) => [x0 + i * dx, y]));
const grid = (step = 40) =>
  [...range(step, W, step).map((x) => vline(x)), ...range(step, H, step).map((y) => hline(y))].join(
    "",
  );
function range(start: number, end: number, step = 1): number[] {
  const out: number[] = [];
  for (let v = start; v < end; v += step) {
    out.push(v);
  }
  return out;
}
/** Deterministic pseudo-random, so reruns produce identical PNGs. */
function rng(seed: number): () => number {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

/** A camera frame: horizon, road, and detection boxes, scaled into (x, y, w, h). */
function cameraScene(x: number, y: number, w: number, h: number, seed: number): string {
  const r = rng(seed);
  const hz = y + h * 0.45;
  const boxes = range(0, 2).map(() => {
    const bw = w * (0.12 + r() * 0.1);
    const bx = x + w * (0.12 + r() * 0.6);
    return box(bx, hz - bw * 0.5, bw, bw * 0.8, r() > 0.5 ? S.orange : S.cyan, 2, 2);
  });
  return [
    rect(x, y, w, h, SURFACE, 4),
    `<path d="M${x + w * 0.42} ${hz}L${x + w * 0.58} ${hz}L${x + w * 0.9} ${y + h}L${x + w * 0.1} ${y + h}Z" fill="${RAISED}"/>`,
    hline(hz, x, x + w, LINE),
    ...boxes,
  ].join("");
}

const THUMBNAILS: Record<string, () => string> = {
  ThreeDeeRender() {
    const r = rng(3);
    // Perspective floor grid toward a vanishing point.
    const vp: [number, number] = [140, 84];
    const floor = [
      ...range(-3, 4).map((i) =>
        stroke(`M${140 + i * 120} 230L${vp[0] + i * 12} ${vp[1]}`, LINE, 1),
      ),
      ...[84, 104, 134, 176, 226].map((y) => hline(y, 0, W)),
    ];
    // A ring of lidar points around the vehicle.
    const points = range(0, 80).map(() => {
      const a = r() * Math.PI * 2;
      const rad = 50 + r() * 60;
      const px = 140 + Math.cos(a) * rad * 1.6;
      const py = 140 + Math.sin(a) * rad * 0.45;
      return dot(px, py, 1.4, py < 140 ? S.cyan : S.blue);
    });
    const cube = (x: number, y: number, s: number, color: string) =>
      stroke(
        `M${x} ${y}h${s}v${s * 0.7}h${-s}Z M${x} ${y}l${s * 0.35} ${-s * 0.25}h${s}l${-s * 0.35} ${s * 0.25} M${x + s} ${y + s * 0.7}l${s * 0.35} ${-s * 0.25}v${-s * 0.7}`,
        color,
        2,
      );
    const axes = [
      stroke("M140 140h26", ERR, 3),
      stroke("M140 140l-14 10", OK, 3),
      stroke("M140 140v-26", S.blue, 3),
    ];
    return `<g transform="translate(0,-26)">${[...floor, ...points, cube(52, 110, 34, S.orange), cube(196, 96, 28, S.yellow), ...axes].join("")}</g>`;
  },

  DiagnosticStatus() {
    const rows = range(0, 9).map((i) => {
      const y = 46 + i * 16;
      return (
        (i % 2 === 0 ? rect(16, y - 5, 248, 16, SURFACE, 0) : "") +
        bar(24, y, 50 + ((i * 37) % 50), LABEL) +
        bar(150, y, 30 + ((i * 23) % 60), BODY)
      );
    });
    return [
      rect(16, 16, 248, 20, RAISED, 4),
      dot(30, 26, 5, OK),
      bar(42, 23, 90, STRONG),
      vline(140, 41, 190),
      ...rows,
    ].join("");
  },

  DiagnosticSummary() {
    const levels = [ERR, WARN, WARN, OK, OK, OK, OK, OK, OK];
    const rows = levels.map((c, i) => {
      const y = 22 + i * 20;
      return (
        rect(16, y - 6, 248, 18, SURFACE, 4) +
        dot(28, y + 3, 4, c) +
        bar(40, y, 70 + ((i * 41) % 70), i < 3 ? STRONG : BODY) +
        bar(200, y, 40 + ((i * 13) % 20), LABEL)
      );
    });
    return rows.join("");
  },

  Image() {
    const r = rng(7);
    // Projected lidar: rows of dots across the lower half.
    const pts = range(0, 90).map(() => {
      const t = r();
      const y = 110 + t * t * 80;
      return dot(16 + r() * 248, y, 1.3, y > 150 ? S.green : S.cyan);
    });
    return [cameraScene(16, 16, 248, 168, 11), ...pts].join("");
  },

  CameraGrid() {
    const cells = [];
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 3; col++) {
        cells.push(cameraScene(16 + col * 84, 16 + row * 86, 80, 82, 20 + row * 3 + col));
      }
    }
    return cells.join("");
  },

  Indicator() {
    return [
      dot(92, 100, 42, `${OK}14`),
      dot(92, 100, 33, `${OK}33`),
      dot(92, 100, 26, OK),
      bar(138, 92, 96, STRONG, 16),
    ].join("");
  },

  Stack() {
    const lines = [S.blue, S.green, S.orange];
    return (
      lines
        .map((c, i) => {
          const y = 16 + i * 58;
          const r = rng(i + 30);
          return (
            rect(16, y, 236, 52) +
            bar(26, y + 9, 60, LABEL) +
            stroke(
              series(
                28,
                18,
                range(0, 13).map(() => y + 26 + r() * 18),
              ),
              c,
              2,
            )
          );
        })
        .join("") + rect(258, 16, 6, 70, RAISED, 3)
    );
  },

  Tab() {
    return [
      rect(16, 16, 76, 26, RAISED, 6),
      bar(26, 26, 40, STRONG),
      bar(104, 26, 40, LABEL),
      bar(160, 26, 40, LABEL),
      stroke("M222 29h12M228 23v12", LABEL, 2),
      rect(16, 46, 248, 138, SURFACE, 6),
      rect(26, 56, 110, 118, RAISED, 4),
      rect(144, 56, 110, 55, RAISED, 4),
      rect(144, 119, 110, 55, RAISED, 4),
    ].join("");
  },

  Gauge() {
    const cx = 140;
    const cy = 122;
    const R = 78;
    const sw = 18;
    const a0 = (-125 * Math.PI) / 180;
    const sweep = (250 * Math.PI) / 180;
    const pt = (a: number, rad = R): [number, number] => [
      cx + rad * Math.sin(a),
      cy - rad * Math.cos(a),
    ];
    const arc = (from: number, to: number) => {
      const [x1, y1] = pt(from);
      const [x2, y2] = pt(to);
      return `M${x1} ${y1}A${R} ${R} 0 ${to - from > Math.PI ? 1 : 0} 1 ${x2} ${y2}`;
    };
    // Value arc as short segments along a red-yellow-green scale, like the panel's default color map.
    const value = 0.68;
    const n = 40;
    const segs = range(0, n).map((i) => {
      const t = i / n;
      if (t > value) {
        return "";
      }
      const color =
        t < 0.5 ? mix("#ff0000", "#ffff00", t * 2) : mix("#ffff00", "#00cc00", (t - 0.5) * 2);
      return stroke(
        arc(a0 + t * sweep, a0 + Math.min(value, t + 1.2 / n) * sweep),
        color,
        sw,
        `stroke-linecap="${i === 0 ? "round" : "butt"}"`,
      );
    });
    const [kx, ky] = pt(a0 + value * sweep);
    return [
      stroke(arc(a0, a0 + sweep), RAISED, sw),
      ...segs,
      dot(kx, ky, 12, STRONG),
      dot(kx, ky, 9, BG),
      bar(112, 114, 56, STRONG, 16),
      bar(52, 178, 18, LABEL),
      bar(210, 178, 18, LABEL),
    ].join("");
  },

  Teleop() {
    const stick = (cx: number, kx: number, ky: number) =>
      dot(cx, 100, 54, SURFACE) +
      `<circle cx="${cx}" cy="100" r="54" fill="none" stroke="${LINE}" stroke-width="2"/>` +
      stroke(`M${cx} 100L${cx + kx} ${100 + ky}`, S.blue, 3) +
      dot(cx + kx, 100 + ky, 18, S.blue) +
      dot(cx, 100, 3, LABEL);
    return stick(76, 0, -28) + stick(204, 24, 6);
  },

  Map() {
    const roads = [
      "M-10 60C60 70 120 40 200 52S270 80 300 70",
      "M60 -10C70 60 90 120 70 210",
      "M180 -10C170 70 200 140 230 210",
      "M-10 150C80 140 150 160 300 140",
    ];
    return [
      `<path d="M210 -10C230 40 250 60 290 70V-10Z" fill="#15232f"/>`,
      `<path d="M0 170C40 160 70 190 110 210H0Z" fill="#14261c"/>`,
      ...roads.map((d) => stroke(d, RAISED, 7)),
      stroke(
        "M34 156C70 130 96 110 120 104S170 90 190 70S226 44 246 36",
        S.purple,
        3,
        `stroke-dasharray="1 7"`,
      ),
      dot(34, 156, 7, S.purple),
      dot(246, 36, 9, `${S.purple}44`),
      dot(246, 36, 5, STRONG),
      rect(236, 150, 28, 34, SURFACE, 6),
      stroke("M243 160h14M250 153v14", BODY, 2),
      stroke("M243 177h14", BODY, 2),
    ].join("");
  },

  Parameters() {
    return [
      rect(16, 16, 248, 22, RAISED, 6),
      stroke("M27 27m-5 0a5 5 0 1 0 10 0a5 5 0 1 0 -10 0M31 31l4 4", LABEL, 2),
      bar(44, 24, 60, LABEL),
      ...range(0, 8).map((i) => {
        const y = 52 + i * 17;
        const changed = i === 2 || i === 5;
        return (
          bar(20, y, 70 + ((i * 29) % 40), LABEL) +
          bar(150, y, 30 + ((i * 17) % 50), changed ? S.orange : BODY) +
          hline(y + 11, 16, 264)
        );
      }),
    ].join("");
  },

  Plot() {
    const r = rng(5);
    const walk = (start: number, amp: number) => {
      let v = start;
      return range(0, 29).map(() => (v += (r() - 0.5) * amp));
    };
    return [
      grid(40),
      stroke(series(0, 10, walk(70, 18)), S.blue),
      stroke(series(0, 10, walk(110, 14)), S.orange),
      stroke(series(0, 10, walk(150, 10)), S.green),
      vline(176, 0, H, BODY),
      rect(186, 20, 74, 52, RAISED, 6),
      ...[S.blue, S.orange, S.green].map(
        (c, i) => dot(197, 34 + i * 12, 3, c) + bar(205, 31 + i * 12, 44, BODY),
      ),
    ].join("");
  },

  PieChart() {
    const cx = 110;
    const cy = 100;
    const R = 76;
    const shares = [0.42, 0.26, 0.18, 0.14];
    const colors = [S.blue, S.orange, S.green, S.purple];
    let a = -Math.PI / 2;
    const slices = shares.map((s, i) => {
      const b = a + s * Math.PI * 2;
      const d = `M${cx} ${cy}L${cx + R * Math.cos(a)} ${cy + R * Math.sin(a)}A${R} ${R} 0 ${s > 0.5 ? 1 : 0} 1 ${cx + R * Math.cos(b)} ${cy + R * Math.sin(b)}Z`;
      a = b;
      return `<path d="${d}" fill="${colors[i]}" stroke="${BG}" stroke-width="3" stroke-linejoin="round"/>`;
    });
    const legend = colors.map(
      (c, i) => dot(206, 70 + i * 20, 4, c) + bar(216, 67 + i * 20, 40, BODY),
    );
    return [...slices, ...legend].join("");
  },

  Publish() {
    return [
      ...messageEditor(),
      rect(206, 158, 58, 26, S.blue, 6),
      stroke("M226 171h18M238 165l6 6l-6 6", BG, 2.5),
    ].join("");
  },

  CallService() {
    return [
      ...messageEditor(118),
      rect(16, 142, 248, 42, SURFACE, 6),
      dot(30, 154, 4, OK),
      bar(40, 151, 70, BODY),
      bar(40, 166, 120, LABEL),
      rect(206, 104, 58, 26, S.blue, 6),
      stroke("M222 117h12M230 111l6 6l-6 6", BG, 2.5),
    ].join("");
  },

  RawMessages() {
    const rows: [number, number, string, number][] = [
      [0, 70, S.cyan, 1],
      [1, 50, S.cyan, 1],
      [2, 40, "", 0],
      [2, 56, "", 0],
      [1, 64, S.cyan, 1],
      [2, 46, "", 0],
      [2, 36, "", 0],
      [2, 52, "", 0],
      [0, 60, S.cyan, 0],
    ];
    return [
      bar(16, 18, 120, STRONG),
      hline(34, 16, 264),
      ...rows.map(([depth, w, c, open], i) => {
        const x = 22 + depth * 16;
        const y = 46 + i * 16;
        const chevron = c
          ? stroke(
              open === 1 ? `M${x - 3} ${y + 1}l3 3l3 -3` : `M${x - 1} ${y - 1}l3 3l-3 3`,
              LABEL,
              1.5,
            )
          : "";
        return (
          chevron +
          bar(x + 8, y, w, c ? BODY : LABEL) +
          (c ? "" : bar(x + 16 + w, y, 24 + ((i * 11) % 24), S.green))
        );
      }),
    ].join("");
  },

  Audio() {
    const r = rng(9);
    const bars = range(0, 52).map((i) => {
      const env = Math.sin((i / 52) * Math.PI) * 0.7 + 0.3;
      const h = (8 + r() * 46) * env;
      return `<rect x="${20 + i * 4.6}" y="${86 - h}" width="2.6" height="${h * 2}" rx="1.3" fill="${i < 32 ? S.blue : RAISED}"/>`;
    });
    return [
      ...bars,
      vline(167, 24, 150, STRONG),
      stroke("M24 176h216", RAISED, 4),
      stroke("M24 176h120", S.blue, 4),
      dot(144, 176, 7, STRONG),
      `<path d="M252 170h4l5-5v22l-5-5h-4z" fill="${BODY}"/>`,
    ].join("");
  },

  Log() {
    const levels = [BODY, BODY, WARN, BODY, ERR, BODY, BODY, WARN, BODY, BODY];
    return [
      rect(16, 14, 248, 22, RAISED, 6),
      bar(26, 22, 70, LABEL),
      ...levels.map((c, i) => {
        const y = 48 + i * 15;
        return (
          bar(16, y, 30, LABEL) +
          rect(52, y - 1, 4, 8, c === BODY ? S.blue : c, 2) +
          bar(64, y, 40 + ((i * 47) % 150), c === BODY ? BODY : c)
        );
      }),
    ].join("");
  },

  StateTransitions() {
    const lanes: [number, string][][] = [
      [
        [60, S.blue],
        [140, S.yellow],
        [280, S.blue],
      ],
      [
        [90, S.green],
        [200, S.orange],
        [280, S.green],
      ],
      [
        [30, S.purple],
        [110, S.blue],
        [180, S.purple],
        [280, S.yellow],
      ],
    ];
    return [
      ...range(40, W, 40).map((x) => vline(x)),
      ...lanes.map((segs, i) => {
        const y = 36 + i * 56;
        let x0 = 0;
        return (
          bar(16, y - 18, 60, LABEL) +
          segs
            .map(([x1, c]) => {
              const r = rect(x0, y, x1 - x0 - 2, 14, c, 2);
              x0 = x1;
              return r;
            })
            .join("")
        );
      }),
      vline(150, 0, H, STRONG),
    ].join("");
  },

  Table() {
    const cols = [16, 56, 128, 200];
    return [
      rect(16, 16, 248, 22, RAISED, 4),
      ...cols.map((x, c) => bar(x + 8, 24, c === 0 ? 20 : 44, STRONG)),
      ...range(0, 8).map((i) => {
        const y = 52 + i * 17;
        return (
          hline(y + 11, 16, 264) +
          cols
            .map((x, c) =>
              bar(
                x + 8,
                y,
                c === 0 ? 16 : 30 + (((i + 1) * (c + 3) * 7) % 30),
                c === 0 ? LABEL : BODY,
              ),
            )
            .join("")
        );
      }),
    ].join("");
  },

  TopicGraph() {
    const node = (x: number, y: number, w: number) =>
      rect(x, y, w, 26, SURFACE, 13) +
      `<rect x="${x}" y="${y}" width="${w}" height="26" rx="13" fill="none" stroke="${S.blue}" stroke-width="2"/>` +
      bar(x + 14, y + 10, w - 28, BODY);
    const topic = (x: number, y: number) =>
      `<rect x="${x - 9}" y="${y - 9}" width="18" height="18" rx="3" transform="rotate(45 ${x} ${y})" fill="${S.purple}"/>`;
    const arrow = (x1: number, y1: number, x2: number, y2: number) =>
      stroke(`M${x1} ${y1}L${x2} ${y2}`, LABEL, 2, `marker-end="url(#a)"`);
    return [
      `<defs><marker id="a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="${LABEL}"/></marker></defs>`,
      node(20, 24, 90),
      node(170, 24, 90),
      arrow(65, 50, 65, 88),
      arrow(198, 50, 158, 88),
      arrow(232, 50, 232, 88),
      topic(65, 104),
      topic(150, 104),
      topic(232, 104),
      arrow(65, 120, 112, 152),
      arrow(150, 120, 140, 152),
      arrow(232, 120, 170, 152),
      node(95, 158, 90),
    ].join("");
  },

  TransformTree() {
    // Indented frame tree; each frame has an RGB axis glyph and a rate pill, one frame is stale.
    const frames: [number, string][] = [
      [0, OK],
      [1, OK],
      [2, OK],
      [2, WARN],
      [1, OK],
      [2, OK],
      [3, OK],
      [1, ERR],
    ];
    const elbows: string[] = [];
    const rows = frames.map(([depth, status], i) => {
      const x = 24 + depth * 22;
      const y = 26 + i * 21;
      if (depth > 0) {
        const parent = frames
          .slice(0, i)
          .map(([d], j) => [d, j] as const)
          .filter(([d]) => d === depth - 1)
          .pop()![1];
        elbows.push(stroke(`M${x - 18} ${26 + parent * 21 + 8}V${y}H${x - 6}`, LINE, 1.5));
      }
      const glyph =
        stroke(`M${x} ${y + 4}h9`, ERR, 2.2) +
        stroke(`M${x} ${y + 4}v-9`, OK, 2.2) +
        stroke(`M${x} ${y + 4}l-5 4`, S.blue, 2.2);
      return (
        glyph +
        bar(x + 16, y - 2, 64 - depth * 8, status === ERR ? LABEL : BODY) +
        bar(212, y - 2, 36, status === OK ? LINE : status, 6) +
        dot(204, y + 1, 3, status)
      );
    });
    return [...elbows, ...rows].join("");
  },

  DataSourceInfo() {
    return [
      ...range(0, 3).map(
        (i) => bar(16, 20 + i * 18, 50, LABEL) + bar(80, 20 + i * 18, 90 + i * 20, BODY),
      ),
      // Message density timeline per topic.
      ...range(0, 5).map((i) => {
        const y = 92 + i * 18;
        const r = rng(i + 40);
        return (
          bar(16, y, 50, LABEL) +
          range(0, 24)
            .map((k) =>
              r() > 0.25
                ? `<rect x="${80 + k * 7.5}" y="${y - 2}" width="5" height="10" rx="1.5" fill="${i === 3 ? S.orange : S.blue}" fill-opacity="${0.35 + r() * 0.65}"/>`
                : "",
            )
            .join("")
        );
      }),
    ].join("");
  },

  Notes() {
    return [
      bar(16, 18, 130, STRONG, 10),
      bar(16, 42, 220, BODY),
      bar(16, 56, 170, BODY),
      ...[true, true, false].map((done, i) => {
        const y = 80 + i * 20;
        return (
          (done
            ? rect(16, y - 3, 12, 12, S.blue, 3) + stroke(`M19 ${y + 3}l2.5 2.5l4 -5`, BG, 2)
            : box(17, y - 2, 10, 10, LABEL, 1.5, 2)) + bar(36, y, 100 + i * 24, done ? LABEL : BODY)
        );
      }),
      rect(16, 146, 248, 38, SURFACE, 6),
      bar(26, 156, 120, LABEL),
      bar(26, 170, 80, LABEL),
    ].join("");
  },

  TopicHealth() {
    const rows: [string, number][] = [
      [OK, 0.95],
      [OK, 0.9],
      [WARN, 0.6],
      [OK, 1],
      [ERR, 0.15],
      [OK, 0.85],
      [OK, 0.92],
    ];
    return [
      ...[OK, WARN, ERR].map(
        (c, i) =>
          `<rect x="${16 + i * 46}" y="14" width="40" height="16" rx="8" fill="${c}22" stroke="${c}" stroke-width="1.5"/>` +
          bar(26 + i * 46, 19, 20, c),
      ),
      ...rows.map(([c, f], i) => {
        const y = 48 + i * 20;
        return (
          dot(22, y + 3, 4, c) +
          bar(32, y, 70 + ((i * 23) % 30), BODY) +
          rect(150, y, 80, 6, RAISED, 3) +
          rect(150, y, 80 * f, 6, c, 3) +
          bar(238, y, 26, LABEL)
        );
      }),
    ].join("");
  },

  Watch() {
    const r = rng(12);
    return range(0, 8)
      .map((i) => {
        const y = 22 + i * 21;
        const hot = i === 2 || i === 6;
        const spark = stroke(
          series(
            214,
            5,
            range(0, 11).map(() => y + 3 + (r() - 0.5) * 12),
          ),
          S.orange,
          1.8,
        );
        return (
          (hot ? rect(16, y - 7, 248, 20, `${S.yellow}1f`, 4) : "") +
          bar(22, y, 80 + ((i * 31) % 40), S.cyan) +
          bar(150, y, 40, hot ? S.yellow : BODY) +
          bar(196, y, 10, LABEL) +
          spark
        );
      })
      .join("");
  },

  VariableSlider() {
    return [
      bar(40, 64, 90, LABEL),
      bar(204, 60, 36, STRONG, 12),
      stroke("M40 112H240", RAISED, 6),
      stroke("M40 112H158", S.purple, 6),
      ...range(0, 6).map((i) => vline(40 + i * 40, 128, 136, LABEL)),
      dot(158, 112, 12, STRONG),
      dot(158, 112, 6, S.purple),
    ].join("");
  },

  UserScriptEditor() {
    const lines: [number, [string, number][]][] = [
      [
        0,
        [
          [S.purple, 40],
          [S.cyan, 50],
          [LABEL, 20],
        ],
      ],
      [0, []],
      [
        0,
        [
          [S.purple, 30],
          [S.yellow, 60],
          [LABEL, 40],
        ],
      ],
      [
        1,
        [
          [S.purple, 36],
          [S.cyan, 44],
          [LABEL, 14],
          [S.green, 46],
        ],
      ],
      [
        1,
        [
          [S.blue, 50],
          [LABEL, 30],
        ],
      ],
      [
        2,
        [
          [S.cyan, 40],
          [S.orange, 30],
        ],
      ],
      [1, [[LABEL, 10]]],
      [
        1,
        [
          [S.purple, 40],
          [BODY, 60],
        ],
      ],
      [0, [[LABEL, 10]]],
    ];
    return [
      rect(16, 16, 22, 168, SURFACE, 4),
      ...lines.map(([indent, toks], i) => {
        const y = 24 + i * 18;
        let x = 52 + indent * 16;
        return (
          bar(23, y, 8, LABEL) +
          toks
            .map(([c, w]) => {
              const b = bar(x, y, w, c);
              x += w + 6;
              return b;
            })
            .join("")
        );
      }),
    ].join("");
  },

  PlaybackPerformance() {
    const r = rng(21);
    const metrics: [string, number][] = [
      [S.green, 4],
      [S.blue, 10],
      [S.purple, 16],
      [S.orange, 12],
    ];
    return metrics
      .map(([c, amp], i) => {
        const y = 16 + i * 44;
        const base = y + 28;
        const ys = range(0, 15).map((k) => base - k * (i === 2 ? 0.9 : 0) - r() * amp);
        return (
          (i > 0 ? hline(y - 4, 16, 264) : "") +
          bar(16, y + 6, 60, LABEL) +
          bar(16, y + 20, 36 + i * 6, STRONG, 10) +
          `<path d="${series(130, 9.5, ys)}L263 ${y + 36}L130 ${y + 36}Z" fill="${c}" fill-opacity="0.12"/>` +
          stroke(series(130, 9.5, ys), c, 2)
        );
      })
      .join("");
  },
};

/** Shared by Publish and Call Service: a JSON-like message being edited. */
function messageEditor(height = 132): string[] {
  const lines: [number, number, string][] = [
    [0, 8, LABEL],
    [1, 40, S.cyan],
    [1, 50, S.cyan],
    [2, 30, S.cyan],
    [2, 36, S.cyan],
    [1, 8, LABEL],
    [0, 8, LABEL],
  ];
  const visible = lines.slice(0, Math.floor((height - 16) / 16));
  return [
    rect(16, 16, 248, height - 16 + 4, SURFACE, 6),
    ...visible.map(([indent, w, c], i) => {
      const y = 28 + i * 16;
      const x = 28 + indent * 16;
      return (
        bar(x, y, w, c) + (c === S.cyan ? bar(x + w + 6, y, 24 + ((i * 13) % 20), S.green) : "")
      );
    }),
  ];
}

function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `#${pa
    .map((v, i) =>
      Math.round(v + (pb[i]! - v) * t)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

const panelsDir = path.join(import.meta.dirname, "../packages/suite-base/src/panels");
const only = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H } });
for (const [dir, draw] of Object.entries(THUMBNAILS)) {
  if (only.length > 0 && !only.includes(dir)) {
    continue;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${BG}"/>${draw()}</svg>`;
  await page.setContent(`<body style="margin:0;background:${BG}">${svg}</body>`);
  await page.screenshot({
    path: path.join(panelsDir, dir, "thumbnail.png"),
    clip: { x: 0, y: 0, width: W, height: H },
  });
  console.log(`${dir}/thumbnail.png`);
}
await browser.close();
