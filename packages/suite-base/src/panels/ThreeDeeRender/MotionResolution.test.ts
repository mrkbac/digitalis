// SPDX-License-Identifier: MPL-2.0

import { MotionResolution } from "./MotionResolution";

const REFRESH = 1000 / 60;

/** Three frames of `frameMs`, each right after the last; returns whether the scale changed */
function frames(motion: MotionResolution, frameMs: number, intervalMs = frameMs): boolean {
  let changed = false;
  for (let i = 0; i < 3; i++) {
    changed = motion.frameDone(frameMs, intervalMs, REFRESH) || changed;
  }
  return changed;
}

describe("MotionResolution", () => {
  it("lowers the resolution while slow frames move the camera, and restores it at rest", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(3);
    expect(motion.move()).toBe(false);

    // 50 ms frames at 60 Hz: 3x over budget, so a third of the pixels, sqrt(1/3) = 0.577 -> 0.5
    expect(frames(motion, 50)).toBe(true);
    expect(motion.scale()).toBe(0.5);

    expect(motion.rest()).toBe(true);
    expect(motion.scale()).toBe(1);
  });

  it("starts the next camera move at the scale found before", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(3);
    motion.move();
    frames(motion, 50);
    motion.rest();

    expect(motion.move()).toBe(true);
    expect(motion.scale()).toBe(0.5);
  });

  it("never draws below one pixel per CSS pixel", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(3);
    motion.move();
    frames(motion, 1000);
    expect(motion.scale()).toBeCloseTo(1 / 3);
    expect(frames(motion, 1000)).toBe(false);
  });

  it("keeps full resolution on a display with a pixel ratio of 1", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(1);
    motion.move();
    expect(frames(motion, 100)).toBe(false);
    expect(motion.scale()).toBe(1);
  });

  it("ignores frames that waited for input rather than for the GPU", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(3);
    motion.move();
    // Drawn in 5 ms, 100 ms apart: the camera just moved slowly
    expect(frames(motion, 5, 100)).toBe(false);
    expect(motion.scale()).toBe(1);
  });

  it("ignores a single slow frame among fast ones", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(3);
    motion.move();
    motion.frameDone(5, 16, REFRESH);
    motion.frameDone(200, 200, REFRESH);
    expect(motion.frameDone(5, 16, REFRESH)).toBe(false);
    expect(motion.scale()).toBe(1);
  });

  it("raises the resolution step by step once frames are fast again", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(3);
    motion.move();
    frames(motion, 50);
    expect(frames(motion, 4)).toBe(true);
    expect(motion.scale()).toBe(0.625);
    // Within budget but not fast: stays
    expect(frames(motion, 12)).toBe(false);
    expect(motion.scale()).toBe(0.625);
  });

  it("measures nothing at rest", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(3);
    expect(frames(motion, 1000)).toBe(false);
    expect(motion.scale()).toBe(1);
  });
});
