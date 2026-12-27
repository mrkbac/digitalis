// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";

import { PathSampleColumns } from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";
import { messagesToDataset } from "@digitalis/suite-base/panels/StateTransitions/messagesToDataset";
import type { StateTransitionPath } from "@digitalis/suite-base/panels/StateTransitions/types";

/** A stretch of one state, in seconds since the start of playback */
export type StateSegment = { start: number; end: number; label: string; color: string };

/** The stretches of each state, as State Transitions draws them. The last one goes on to `endSec`. */
export function stateSegments(
  samples: PathSampleColumns,
  path: StateTransitionPath,
  startTime: Time,
  endSec: number,
): StateSegment[] {
  const { data } = messagesToDataset({
    path,
    pathIndex: 0,
    startTime,
    y: 0,
    // Thinned samples merge short states, the record of changes doesn't
    blocks: [samples.hasAllChanges() ? samples.changes() : samples],
    showPoints: false,
  });
  const segments: StateSegment[] = [];
  let open: StateSegment | undefined;
  for (const point of data) {
    if (!point) {
      continue;
    }
    if (open && (point.label != undefined || Number.isNaN(point.y))) {
      open.end = point.x;
      open = undefined;
    }
    if (point.label != undefined) {
      open = { start: point.x, end: endSec, label: point.label, color: point.labelColor ?? "" };
      segments.push(open);
    }
  }
  return segments;
}

/** A segment as drawn, in px */
export type DrawnSegment = { left: number; width: number; segment: StateSegment };

/** Even the shortest state stays visible */
const MIN_WIDTH_PX = 2;

/** Lays the segments out on `width` px for `endSec` seconds; the ones before the start are left out. */
export function layoutSegments(
  segments: readonly StateSegment[],
  endSec: number,
  width: number,
): DrawnSegment[] {
  if (endSec <= 0 || width <= 0) {
    return [];
  }
  const drawn: DrawnSegment[] = [];
  for (const segment of segments) {
    if (segment.end < 0 || segment.start > endSec) {
      continue;
    }
    const left = Math.min((Math.max(segment.start, 0) / endSec) * width, width - MIN_WIDTH_PX);
    const right = (Math.min(segment.end, endSec) / endSec) * width;
    drawn.push({ left, width: Math.max(right - left, MIN_WIDTH_PX), segment });
  }
  return drawn;
}

/**
 * The segment at `x`. A short one within `reachPx` wins over the long one around it: it is what one
 * aims for, and too narrow to hit.
 */
export function segmentAt(
  drawn: readonly DrawnSegment[],
  x: number,
  reachPx: number,
): StateSegment | undefined {
  let best: { segment: StateSegment; distance: number } | undefined;
  for (const { left, width, segment } of drawn) {
    const outside = Math.max(left - x, x - (left + width), 0);
    if (outside > (width < reachPx ? reachPx : 0)) {
      continue;
    }
    // Long segments only count where no short one is in reach
    const distance = width < reachPx ? Math.abs(left + width / 2 - x) : reachPx * 2;
    if (!best || distance <= best.distance) {
      best = { segment, distance };
    }
  }
  return best?.segment;
}
