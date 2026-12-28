// SPDX-License-Identifier: MPL-2.0

import { clearance, WORLD_SIZE, type Point2 } from "./world";

const CELL = 0.25;
const COLUMNS = WORLD_SIZE.x / CELL;
const ROWS = WORLD_SIZE.y / CELL;
/** The robot's radius with a margin. */
const MIN_CLEARANCE = 0.45;
/** Paths keep this far from racks where there is room. */
const WANTED_CLEARANCE = 1;

const cellCenter = (index: number): Point2 => ({
  x: ((index % COLUMNS) + 0.5) * CELL - WORLD_SIZE.x / 2,
  y: (Math.floor(index / COLUMNS) + 0.5) * CELL - WORLD_SIZE.y / 2,
});

/** What it costs to cross each cell, Infinity where the robot doesn't fit. */
const COSTS = Array.from({ length: COLUMNS * ROWS }, (_, index) => {
  const room = clearance(cellCenter(index));
  return room < MIN_CLEARANCE ? Infinity : 1 + 3 * Math.max(0, WANTED_CLEARANCE - room);
});

const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);

/** The cell the robot can stand in that is nearest to a point. */
function nearestFreeCell(point: Point2): number {
  let best = 0;
  let bestDistance = Infinity;
  COSTS.forEach((cost, index) => {
    const away = distance(cellCenter(index), point);
    if (cost < Infinity && away < bestDistance) {
      best = index;
      bestDistance = away;
    }
  });
  return best;
}

/** Whether the straight line between two points costs no more than the path it would replace. */
function isStraightFree(a: Point2, b: Point2): boolean {
  const steps = Math.ceil(distance(a, b) / 0.1);
  for (let i = 0; i <= steps; i++) {
    const t = i / Math.max(1, steps);
    if (clearance({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }) < 0.8) {
      return false;
    }
  }
  return true;
}

/**
 * The way from one point to another around racks and walls (A*), ending at the free place nearest to
 * the goal.
 */
export function planPath(from: Point2, to: Point2): Point2[] {
  const start = nearestFreeCell(from);
  const goal = nearestFreeCell(to);
  const goalPoint = cellCenter(goal);
  const costs = new Map([[start, 0]]);
  const cameFrom = new Map<number, number>();
  const open = new Map([[start, distance(cellCenter(start), goalPoint)]]);
  while (open.size > 0) {
    let current = -1;
    let least = Infinity;
    for (const [cell, estimate] of open) {
      if (estimate < least) {
        least = estimate;
        current = cell;
      }
    }
    if (current === goal) {
      break;
    }
    open.delete(current);
    const column = current % COLUMNS;
    const row = Math.floor(current / COLUMNS);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = column + dx;
        const y = row + dy;
        if ((dx === 0 && dy === 0) || x < 0 || y < 0 || x >= COLUMNS || y >= ROWS) {
          continue;
        }
        const next = y * COLUMNS + x;
        const cost = costs.get(current)! + COSTS[next]! * CELL * Math.hypot(dx, dy);
        if (cost < (costs.get(next) ?? Infinity)) {
          costs.set(next, cost);
          cameFrom.set(next, current);
          open.set(next, cost + distance(cellCenter(next), goalPoint));
        }
      }
    }
  }

  const cells = [goalPoint];
  for (let cell = cameFrom.get(goal); cell != undefined; cell = cameFrom.get(cell)) {
    cells.unshift(cellCenter(cell));
  }
  // Straight lines where the robot has room, instead of the grid's steps
  const path = [from];
  let anchor = from;
  for (let i = 1; i < cells.length; i++) {
    if (!isStraightFree(anchor, cells[i]!)) {
      anchor = cells[i - 1]!;
      path.push(anchor);
    }
  }
  path.push(cells.at(-1)!);
  return path;
}
