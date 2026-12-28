// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import type { CameraState } from "./camera";

/** Slow in, slow out: for a view that travels. */
const ease = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

/**
 * The camera at `progress` (0 to 1) on its way between two states that look in the same direction,
 * such as before and after fitting the view to the data.
 */
export function cameraOnTheWay(from: CameraState, to: CameraState, progress: number): CameraState {
  if (progress >= 1) {
    return to;
  }
  const t = ease(Math.max(progress, 0));
  const between = (index: 0 | 1 | 2) =>
    THREE.MathUtils.lerp(from.targetOffset[index], to.targetOffset[index], t);
  return {
    ...to,
    targetOffset: [between(0), between(1), between(2)],
    // Zooming feels even when each frame scales the view by the same factor
    distance: from.distance > 0 ? from.distance * (to.distance / from.distance) ** t : to.distance,
    far: Math.max(from.far, to.far),
  };
}
