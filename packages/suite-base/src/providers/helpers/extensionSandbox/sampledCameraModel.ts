// SPDX-License-Identifier: MPL-2.0

import type { ICameraModel, Vector2, Vector3 } from "@digitalis/suite";

/** A function of the pixel, sampled at n x n pixels over the image plus one more on each side */
export type SampledGrid = { n: number; samples: Float64Array };

export type SampledCameraModel = Pick<
  ICameraModel,
  "width" | "height" | "fx" | "fy" | "cx" | "cy"
> & {
  plane: SampledGrid;
  ray: SampledGrid;
};

/** Catmull-Rom spline between `b` and `c` */
function cubic(a: number, b: number, c: number, d: number, t: number): number {
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

function interpolate({ n, samples }: SampledGrid, axis: number, u: number, v: number): number {
  const size = n + 2;
  const column = Math.min(Math.max(Math.floor(u), 0), n - 2);
  const row = Math.min(Math.max(Math.floor(v), 0), n - 2);
  const s = u - column;
  const t = v - row;
  const at = (dRow: number, dColumn: number) =>
    samples[((row + 1 + dRow) * size + column + 1 + dColumn) * 3 + axis]!;
  if (s >= 0 && s <= 1 && t >= 0 && t <= 1) {
    const alongRow = (dRow: number) =>
      cubic(at(dRow, -1), at(dRow, 0), at(dRow, 1), at(dRow, 2), s);
    const value = cubic(alongRow(-1), alongRow(0), alongRow(1), alongRow(2), t);
    if (Number.isFinite(value)) {
      return value;
    }
  }
  // Beyond the image, or next to pixels the lens can't see: continue in a straight line
  const top = at(0, 0) + s * (at(0, 1) - at(0, 0));
  const bottom = at(1, 0) + s * (at(1, 1) - at(1, 0));
  return top + t * (bottom - top);
}

/**
 * A camera model that runs in an extension's sandbox. The app projects pixels synchronously, so the
 * sandbox sends samples dense enough to read the model from.
 */
export function createSampledCameraModel(model: SampledCameraModel): ICameraModel {
  const { width, height, fx, fy, cx, cy, plane, ray } = model;
  const read = (grid: SampledGrid, out: Vector3, pixel: Readonly<Vector2>) => {
    const u = (pixel.x / width) * (grid.n - 1);
    const v = (pixel.y / height) * (grid.n - 1);
    out.x = interpolate(grid, 0, u, v);
    out.y = interpolate(grid, 1, u, v);
    out.z = interpolate(grid, 2, u, v);
    return out;
  };
  return {
    ...{ width, height, fx, fy, cx, cy },
    projectPixelTo3dPlane: (out, pixel) => read(plane, out, pixel),
    projectPixelTo3dRay: (out, pixel) => {
      read(ray, out, pixel);
      const length = Math.hypot(out.x, out.y, out.z);
      out.x /= length;
      out.y /= length;
      out.z /= length;
      return out;
    },
  };
}
