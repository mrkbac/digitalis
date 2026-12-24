// SPDX-License-Identifier: MPL-2.0

import { cameraOnTheWay } from "./cameraGlide";
import { DEFAULT_CAMERA_STATE } from "./defaults";

describe("cameraOnTheWay", () => {
  const from = {
    ...DEFAULT_CAMERA_STATE,
    distance: 10,
    far: 500,
    targetOffset: [0, 0, 0] as const,
  };
  const to = {
    ...DEFAULT_CAMERA_STATE,
    distance: 1000,
    far: 50,
    targetOffset: [8, -4, 2] as const,
  };

  it("starts at the old view and ends at the new one", () => {
    const start = cameraOnTheWay(from, to, 0);
    expect(start.targetOffset).toEqual([0, 0, 0]);
    expect(start.distance).toBe(10);
    expect(cameraOnTheWay(from, to, 1)).toBe(to);
    expect(cameraOnTheWay(from, to, 1.4)).toBe(to);
  });

  it("is halfway at half time, zooming by an even factor and clipping nothing on the way", () => {
    const middle = cameraOnTheWay(from, to, 0.5);
    expect(middle.targetOffset).toEqual([4, -2, 1]);
    expect(middle.distance).toBeCloseTo(100);
    expect(middle.far).toBe(500);
  });
});
