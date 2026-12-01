// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { CameraInfo } from "@lichtblick/suite";

import { PinholeCameraModel } from "./PinholeCameraModel";

// Example real-world plumb_bob distortion parameters
const D1 = [
  -0.363528858080088, 0.16117037733986861, -8.1109585007538829e-5, -0.00044776712298447841, 0.0,
];

// Example real-world rational_polynomial distortion parameters
const D2 = [
  0.023768356069922447, -0.31508326530456543, -0.000028460506655392237, -0.000457515794551,
  -0.01789267733693123, 0.4375666677951813, -0.39708587527275085, -0.10816607624292374,
];

/**
The values in these tests are taken from the ROS Noetic Python implementation of image_geometry
using the following script:

```python
from image_geometry import PinholeCameraModel
from sensor_msgs.msg import CameraInfo
import math
width = 640.0
height = 480.0
fov = 60
cx = width / 2.0
cy = height / 2.0
fx = width / (2.0 * math.tan((fov * math.pi) / 360.0))
fy = fx
msg = CameraInfo()
msg.height = height
msg.width = width
msg.distortion_model = ''
msg.K = [fx,  0.0, cx, 0.0, fy,  cy, 0.0, 0.0, 1.0]
msg.R = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
msg.P = [fx,  0.0, cx,  0.0, 0.0, fx,  cy,  0.0, 0.0, 0.0, 1.0, 0.0]
model = PinholeCameraModel()
model.fromCameraInfo(msg)
print("projectPixelTo3dRay((100.0, 100.0))", model.projectPixelTo3dRay((100.0, 100.0)))
print("projectPixelTo3dRay((0.0, 0.0))", model.projectPixelTo3dRay((0.0, 0.0)))
print("rectifyPoint((320.0, 240.0))", model.rectifyPoint((320.0, 240.0)))
print("rectifyPoint((100.0, 100.0))", model.rectifyPoint((100.0, 100.0)))

print("==== plumb_bob ====")
msg.distortion_model = "plumb_bob"
msg.D = [-0.363528858080088, 0.16117037733986861, -8.1109585007538829e-05, -0.00044776712298447841, 0.0]
model.fromCameraInfo(msg)
print("projectPixelTo3dRay((100.0, 100.0))", model.projectPixelTo3dRay((100.0, 100.0)))
print("rectifyPoint((320.0, 240.0))", model.rectifyPoint((320.0, 240.0)))
print("rectifyPoint((0.0, 0.0))", model.rectifyPoint((0.0, 0.0)))

print("==== rational_polynomial ====")
msg.distortion_model = "plumb_bob"
msg.D = [
  0.023768356069922447,
  -0.31508326530456543,
  -0.000028460506655392237,
  -0.000457515794551,
  -0.01789267733693123,
  0.4375666677951813,
  -0.39708587527275085,
  -0.10816607624292374,
]
model.fromCameraInfo(msg)
print("rectifyPoint((320.0, 240.0))", model.rectifyPoint((320.0, 240.0)))
print("rectifyPoint((0.0, 0.0))", model.rectifyPoint((0.0, 0.0)))
```
*/

function makeCameraInfo(
  width: number,
  height: number,
  fov: number,
  distortionModel = "",
  D = [0, 0, 0, 0, 0, 0, 0, 0],
): CameraInfo {
  const cx = width / 2;
  const cy = height / 2;
  const fx = width / (2 * Math.tan((fov * Math.PI) / 360));
  const fy = fx;
  return {
    D,
    // prettier-ignore
    K: [fx, 0, cx, 0, fy, cy, 0, 0, 1],
    R: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    // prettier-ignore
    P: [fx, 0, cx, 0, 0, fy, cy, 0, 0, 0, 1, 0],
    width,
    height,
    binning_x: 0,
    binning_y: 0,
    distortion_model: distortionModel,
    roi: { x_offset: 0, y_offset: 0, do_rectify: false, height: 0, width: 0 },
  };
}

describe("PinholeCameraModel", () => {
  it("projectPixelTo3dPlane", () => {
    const model = new PinholeCameraModel(makeCameraInfo(640, 480, 90));
    const point = { x: 0, y: 0, z: 0 };

    model.projectPixelTo3dPlane(point, { x: 320, y: 240 });
    expect(point).toEqual({ x: 0, y: 0, z: 1 });

    model.projectPixelTo3dPlane(point, { x: 100, y: 100 });
    expect(point).toEqual({
      x: expect.closeTo(-0.6875),
      y: expect.closeTo(-0.4375),
      z: 1,
    });
  });

  it("projectPixelTo3dRay", () => {
    let model = new PinholeCameraModel(makeCameraInfo(640, 480, 90));
    const ray = { x: 0, y: 0, z: 0 };

    model.projectPixelTo3dRay(ray, { x: 320, y: 240 });
    expect(ray).toEqual({ x: 0, y: 0, z: 1 });

    model.projectPixelTo3dRay(ray, { x: 100, y: 100 });
    expect(ray).toEqual({
      x: expect.closeTo(-0.5329517414226601),
      y: expect.closeTo(-0.33915110817805644),
      z: expect.closeTo(0.7752025329784149),
    });

    model = new PinholeCameraModel(makeCameraInfo(640, 480, 60));
    model.projectPixelTo3dRay(ray, { x: 0, y: 0 });
    expect(ray).toEqual({
      x: expect.closeTo(-0.4681645887845223),
      y: expect.closeTo(-0.3511234415883917),
      z: expect.closeTo(0.8108848540793832),
    });
  });

  it.each([
    ["plumb_bob", D1],
    ["rational_polynomial", D2],
  ])("distortNormalized inverts undistortNormalized (%s)", (model_, D) => {
    const model = new PinholeCameraModel(makeCameraInfo(640, 480, 60, model_, D));
    const point = { x: -0.5, y: -0.4 };
    model.undistortNormalized(point, point, /*iterations=*/ 8);
    model.distortNormalized(point, point);
    expect(point).toEqual({ x: expect.closeTo(-0.5, 2), y: expect.closeTo(-0.4, 2) });
  });

  describe("equidistant (Kannala-Brandt fisheye)", () => {
    // Reference values from OpenCV: cv2.fisheye.projectPoints / undistortPoints with this K and D
    const fisheye: CameraInfo = {
      width: 640,
      height: 480,
      binning_x: 0,
      binning_y: 0,
      roi: { x_offset: 0, y_offset: 0, width: 0, height: 0, do_rectify: false },
      distortion_model: "equidistant",
      D: [0.1, -0.02, 0.005, -0.001],
      K: [400, 0, 320, 0, 410, 240, 0, 0, 1],
      R: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      P: [400, 0, 320, 0, 0, 410, 240, 0, 0, 0, 1, 0],
    };
    const cases: [{ x: number; y: number }, { x: number; y: number }][] = [
      [
        { x: 0.3, y: -0.2 },
        { x: 436.51847473, y: 160.37904227 },
      ],
      [
        { x: 1.2, y: 0.8 },
        { x: 666.37493592, y: 476.68953955 },
      ],
      [
        { x: 0, y: 0 },
        { x: 320, y: 240 },
      ],
    ];

    it.each(cases)("unprojects pixel to plane point %o", (plane, pixel) => {
      const model = new PinholeCameraModel(fisheye);
      const out = model.projectPixelTo3dPlane({ x: 0, y: 0, z: 0 }, pixel);
      expect(out.x).toBeCloseTo(plane.x, 6);
      expect(out.y).toBeCloseTo(plane.y, 6);
      expect(out.z).toBe(1);
    });

    it.each(cases)("projects plane point %o to pixel", (plane, pixel) => {
      const model = new PinholeCameraModel(fisheye);
      const out = model.distortNormalized({ x: 0, y: 0 }, plane);
      expect(400 * out.x + 320).toBeCloseTo(pixel.x, 5);
      expect(410 * out.y + 240).toBeCloseTo(pixel.y, 5);
    });

    it("unprojects rays beyond 90 degrees from the optical axis", () => {
      // theta = 2 rad with D = [0.05, 0, 0, 0]: theta_d = 2 * (1 + 0.05 * 4) = 2.4
      const model = new PinholeCameraModel({ ...fisheye, D: [0.05, 0, 0, 0] });
      const ray = model.projectPixelTo3dRay({ x: 0, y: 0, z: 0 }, { x: 320 + 400 * 2.4, y: 240 });
      expect(ray.x).toBeCloseTo(Math.sin(2), 6);
      expect(ray.y).toBeCloseTo(0, 6);
      expect(ray.z).toBeCloseTo(Math.cos(2), 6);
    });
  });
});
