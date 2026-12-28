// SPDX-License-Identifier: MPL-2.0

/** A made-up warehouse, in meters, with the map frame in its middle and z = 0 on the floor. */

export type Point2 = { x: number; y: number };
export type Color = readonly [r: number, g: number, b: number];
type BoxKind = "wall" | "post" | "beam" | "shelf" | "carton";
/** An upright box: its center and full size. */
export type Box = Point2 & {
  z: number;
  size: readonly [x: number, y: number, z: number];
  color: Color;
  kind: BoxKind;
};

export const WORLD_SIZE = { x: 24, y: 16 };
const WALL_HEIGHT = 3.4;

const RACK = { length: 7, depth: 1, slots: 7, levels: [0.12, 1.2, 2.25], height: 3 };
const RACK_ROWS = [-5, -1.7, 1.7, 5];
const RACK_COLUMNS = [-5, 5];

const COLORS = {
  wall: [0.8, 0.82, 0.85],
  post: [0.12, 0.31, 0.62],
  beam: [0.95, 0.45, 0.11],
  shelf: [0.62, 0.65, 0.69],
} as const satisfies Record<string, Color>;
const CARTON_COLORS: readonly Color[] = [
  [0.79, 0.61, 0.41],
  [0.72, 0.53, 0.33],
  [0.85, 0.69, 0.49],
  [0.13, 0.55, 0.55],
];
/** Few sizes, so that one marker can draw all cartons of a size. */
const CARTON_SIZES = [
  [0.78, 0.8, 0.72],
  [0.6, 0.7, 0.5],
  [0.7, 0.6, 0.38],
] as const;

/** Where goods are picked: in the aisles, facing a rack. */
export const PICK_SPOTS: readonly Point2[] = RACK_COLUMNS.flatMap((x) =>
  [-3.35, 0, 3.35].flatMap((y) => [
    { x: x - 2, y },
    { x: x + 1.5, y },
  ]),
);
export const DROP_SPOT: Point2 = { x: 10.6, y: -6.4 };
export const DOCK: Point2 = { x: -10.8, y: 6.6 };

/** The same numbers on every run, so tests and pictures can be compared. */
export function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function createWalls(): Box[] {
  const { x, y } = WORLD_SIZE;
  const wall = (cx: number, cy: number, sx: number, sy: number): Box => ({
    x: cx,
    y: cy,
    z: WALL_HEIGHT / 2,
    size: [sx, sy, WALL_HEIGHT],
    color: COLORS.wall,
    kind: "wall",
  });
  return [
    wall(0, y / 2, x, 0.1),
    wall(0, -y / 2, x, 0.1),
    wall(x / 2, 0, 0.1, y),
    wall(-x / 2, 0, 0.1, y),
  ];
}

function createRack(center: Point2, random: () => number): Box[] {
  const boxes: Box[] = [];
  const slotWidth = RACK.length / RACK.slots;
  const left = center.x - RACK.length / 2;
  const sides = [-RACK.depth / 2, RACK.depth / 2];
  for (let slot = 0; slot <= RACK.slots; slot++) {
    for (const side of sides) {
      boxes.push({
        x: left + slot * slotWidth,
        y: center.y + side,
        z: RACK.height / 2,
        size: [0.08, 0.08, RACK.height],
        color: COLORS.post,
        kind: "post",
      });
    }
  }
  for (let slot = 0; slot < RACK.slots; slot++) {
    const x = left + (slot + 0.5) * slotWidth;
    for (const level of RACK.levels) {
      boxes.push({
        x,
        y: center.y,
        z: level,
        size: [slotWidth, RACK.depth, 0.04],
        color: COLORS.shelf,
        kind: "shelf",
      });
      for (const side of sides) {
        boxes.push({
          x,
          y: center.y + side,
          z: level,
          size: [slotWidth, 0.05, 0.12],
          color: COLORS.beam,
          kind: "beam",
        });
      }
      if (random() < 0.82) {
        const size = CARTON_SIZES[Math.floor(random() * CARTON_SIZES.length)]!;
        boxes.push({
          x: x + (random() - 0.5) * 0.08,
          y: center.y + (random() - 0.5) * 0.12,
          z: level + 0.02 + size[2] / 2,
          size,
          color: CARTON_COLORS[Math.floor(random() * CARTON_COLORS.length)]!,
          kind: "carton",
        });
      }
    }
  }
  return boxes;
}

/** Everything that stands still. */
export function createWarehouse(): Box[] {
  const random = createRandom(7);
  return [
    ...createWalls(),
    ...RACK_ROWS.flatMap((y) => RACK_COLUMNS.flatMap((x) => createRack({ x, y }, random))),
  ];
}

const FOOTPRINTS = [
  ...RACK_ROWS.flatMap((y) =>
    RACK_COLUMNS.map((x) => ({ x, y, halfX: RACK.length / 2, halfY: RACK.depth / 2 })),
  ),
];

/** Distance to the nearest rack or wall, negative inside a rack or beyond a wall. */
export function clearance({ x, y }: Point2): number {
  let nearest = Math.min(WORLD_SIZE.x / 2 - Math.abs(x), WORLD_SIZE.y / 2 - Math.abs(y));
  for (const rack of FOOTPRINTS) {
    const dx = Math.abs(x - rack.x) - rack.halfX;
    const dy = Math.abs(y - rack.y) - rack.halfY;
    nearest = Math.min(
      nearest,
      dx < 0 && dy < 0 ? Math.max(dx, dy) : Math.hypot(Math.max(dx, 0), Math.max(dy, 0)),
    );
  }
  return nearest;
}
