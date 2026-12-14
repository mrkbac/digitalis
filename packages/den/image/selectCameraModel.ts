// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { CameraInfo, ICameraModel } from "@digitalis/suite";

import { PinholeCameraModel } from "./PinholeCameraModel";
import { CameraModelsMap } from "./types";

/** Whether an image is the camera's raw output or was already rectified with its CameraInfo */
export type ImageGeometry = "raw" | "rectified";

/**
 * Model for an image that is already rectified: pixels map through P, then back from the
 * rectified frame by R, with no distortion.
 */
class RectifiedCameraModel extends PinholeCameraModel {
  public constructor(info: CameraInfo) {
    const { P } = info;
    super({
      ...info,
      distortion_model: "",
      D: [],
      K: P.length === 12 ? [P[0]!, P[1]!, P[2]!, P[4]!, P[5]!, P[6]!, P[8]!, P[9]!, P[10]!] : [],
    });
  }

  public override projectPixelTo3dPlane(
    out: { x: number; y: number; z: number },
    pixel: Readonly<{ x: number; y: number }>,
  ): { x: number; y: number; z: number } {
    this.#rotatedRay(out, pixel);
    out.x /= out.z;
    out.y /= out.z;
    out.z = 1;
    return out;
  }

  // Normalizes the rotated ray directly: dividing by z first would flip rays behind the plane
  public override projectPixelTo3dRay(
    out: { x: number; y: number; z: number },
    pixel: Readonly<{ x: number; y: number }>,
  ): { x: number; y: number; z: number } {
    this.#rotatedRay(out, pixel);
    const invNorm = 1 / Math.hypot(out.x, out.y, out.z);
    out.x *= invNorm;
    out.y *= invNorm;
    out.z *= invNorm;
    return out;
  }

  /** R^T * [x y 1]^T for the pixel's point on the rectified z = 1 plane */
  #rotatedRay(
    out: { x: number; y: number; z: number },
    pixel: Readonly<{ x: number; y: number }>,
  ): void {
    super.projectPixelTo3dPlane(out, pixel);
    const { R } = this;
    const x = R[0] * out.x + R[3] * out.y + R[6];
    const y = R[1] * out.x + R[4] * out.y + R[7];
    const z = R[2] * out.x + R[5] * out.y + R[8];
    out.x = x;
    out.y = y;
    out.z = z;
  }
}

export const selectCameraModel = (
  cameraInfo: CameraInfo,
  cameraModels: CameraModelsMap,
  geometry: ImageGeometry = "raw",
): ICameraModel => {
  if (geometry === "rectified") {
    return new RectifiedCameraModel(cameraInfo);
  }
  const cameraModel = cameraModels.get(cameraInfo.distortion_model);
  if (cameraModel) {
    return cameraModel.modelBuilder(cameraInfo);
  }
  return new PinholeCameraModel(cameraInfo);
};
