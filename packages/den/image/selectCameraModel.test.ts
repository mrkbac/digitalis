// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { CameraInfo, ICameraModel, Vector3 } from "@digitalis/suite";

import { PinholeCameraModel } from "./PinholeCameraModel";
import { selectCameraModel } from "./selectCameraModel";

class MockCameraModel implements ICameraModel {
  public cx = 0;
  public cy = 0;
  public fx = 0;
  public fy = 0;
  public height = 10;
  public width = 10;
  public projectPixelTo3dPlane(): Vector3 {
    return {} as Vector3;
  }
  public projectPixelTo3dRay(): Vector3 {
    return {} as Vector3;
  }
}

describe("selectCameraModel", () => {
  const createCameraInfo = (customProps: Partial<CameraInfo> = {}): CameraInfo => {
    return {
      D: new Array(12).fill(0),
      P: new Array(12).fill(1),
      K: new Array(9).fill(0),
      R: new Array(9).fill(0),
      binning_x: 0,
      binning_y: 0,
      distortion_model: "",
      height: 10,
      width: 10,
      roi: {
        do_rectify: false,
        height: 10,
        width: 10,
        x_offset: 0,
        y_offset: 0,
      },
      ...customProps,
    };
  };

  it("should return the specific camera model when available", () => {
    const mockCameraModelName = "mock_model";

    const mockCameraInfo = createCameraInfo({ distortion_model: mockCameraModelName });

    const mockCameraModels = new Map([
      [mockCameraModelName, { extensionId: "", modelBuilder: () => new MockCameraModel() }],
    ]);

    const result = selectCameraModel(mockCameraInfo, mockCameraModels);

    expect(result).toBeInstanceOf(MockCameraModel);
  });

  it("should default to PinholeCameraModel when distortion_model not found", () => {
    const mockCameraInfo = createCameraInfo();
    const mockCameraModels = new Map([
      ["TestModel", { extensionId: "", modelBuilder: () => new MockCameraModel() }],
    ]);

    const result = selectCameraModel(mockCameraInfo, mockCameraModels);

    expect(result).toBeInstanceOf(PinholeCameraModel);
  });

  it("prefers an extension model registered for equidistant over the built-in one", () => {
    const result = selectCameraModel(
      createCameraInfo({ distortion_model: "equidistant" }),
      new Map([["equidistant", { extensionId: "", modelBuilder: () => new MockCameraModel() }]]),
    );
    expect(result).toBeInstanceOf(MockCameraModel);
  });

  it("uses the built-in model for equidistant without an extension", () => {
    const result = selectCameraModel(
      createCameraInfo({ distortion_model: "equidistant" }),
      new Map(),
    );
    expect(result).toBeInstanceOf(PinholeCameraModel);
  });

  describe("already rectified images", () => {
    // A rectified image published with the raw camera's CameraInfo (non-zero D)
    const info = createCameraInfo({
      distortion_model: "plumb_bob",
      D: [-0.3, 0.1, 0.001, -0.002, 0],
      K: [500, 0, 320, 0, 500, 240, 0, 0, 1],
      R: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      P: [450, 0, 330, 0, 0, 450, 250, 0, 0, 0, 1, 0],
      width: 640,
      height: 480,
    });
    const corner = { x: 0, y: 0 };

    it("raw (the default) undistorts with K and D as before", () => {
      const out = { x: 0, y: 0, z: 0 };
      selectCameraModel(info, new Map()).projectPixelTo3dPlane(out, corner);
      const expected = new PinholeCameraModel(info).projectPixelTo3dPlane(
        { x: 0, y: 0, z: 0 },
        corner,
      );
      expect(out).toEqual(expected);
      expect(selectCameraModel(info, new Map(), "raw")).toBeInstanceOf(PinholeCameraModel);
    });

    it("rectified maps pixels through P only, with no distortion", () => {
      const out = { x: 0, y: 0, z: 0 };
      const model = selectCameraModel(info, new Map(), "rectified");
      model.projectPixelTo3dPlane(out, corner);
      expect(out.x).toBeCloseTo(-330 / 450, 9);
      expect(out.y).toBeCloseTo(-250 / 450, 9);
      expect(out.z).toBe(1);
      expect([model.fx, model.fy, model.cx, model.cy]).toEqual([450, 450, 330, 250]);
    });

    it("rectified rotates rays from the rectified frame back by R", () => {
      // 0.1 rad about the camera's y axis
      const [c, s] = [Math.cos(0.1), Math.sin(0.1)];
      const rotated = { ...info, R: [c, 0, s, 0, 1, 0, -s, 0, c] };
      const model = selectCameraModel(rotated, new Map(), "rectified");
      const ray = model.projectPixelTo3dRay({ x: 0, y: 0, z: 0 }, { x: 330, y: 250 });
      // The rectified optical axis is R's third row in the camera frame
      expect(ray.x).toBeCloseTo(-s, 9);
      expect(ray.y).toBeCloseTo(0, 9);
      expect(ray.z).toBeCloseTo(c, 9);
      const plane = model.projectPixelTo3dPlane({ x: 0, y: 0, z: 0 }, { x: 330, y: 250 });
      expect(plane.z).toBe(1);
      expect(plane.x).toBeCloseTo(-s / c, 9);
    });

    it("rectified keeps rays that R turns behind the camera plane", () => {
      // Wide image (fx 100) under a 60 degree yaw: the left edge rotates to negative z
      const [c, s] = [Math.cos(Math.PI / 3), Math.sin(Math.PI / 3)];
      const wide = {
        ...info,
        R: [c, 0, s, 0, 1, 0, -s, 0, c],
        P: [100, 0, 320, 0, 0, 100, 240, 0, 0, 0, 1, 0],
      };
      const ray = selectCameraModel(wide, new Map(), "rectified").projectPixelTo3dRay(
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 240 },
      );
      const [x, z] = [-3.2 * c - s, -3.2 * s + c];
      const norm = Math.hypot(x, z);
      expect(ray.x).toBeCloseTo(x / norm, 9);
      expect(ray.y).toBeCloseTo(0, 9);
      expect(ray.z).toBeCloseTo(z / norm, 9);
      expect(ray.z).toBeLessThan(0);
    });

    it("rectified ignores extension models registered for the distortion model", () => {
      const result = selectCameraModel(
        info,
        new Map([["plumb_bob", { extensionId: "", modelBuilder: () => new MockCameraModel() }]]),
        "rectified",
      );
      expect(result).not.toBeInstanceOf(MockCameraModel);
    });
  });
});
