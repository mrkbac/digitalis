// SPDX-License-Identifier: MPL-2.0

import { MotionResolution } from "./MotionResolution";

const REFRESH = 1000 / 60;

/** Five frames of `frameMs`, each right after the last; returns whether the scale changed */
function frames(motion: MotionResolution, frameMs: number, intervalMs = frameMs): boolean {
  let changed = false;
  for (let i = 0; i < 5; i++) {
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

  it("ignores two slow frames among fast ones", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(3);
    motion.move();
    for (const ms of [5, 200, 200, 5]) {
      motion.frameDone(ms, ms, REFRESH);
    }
    expect(motion.frameDone(5, 16, REFRESH)).toBe(false);
    expect(motion.scale()).toBe(1);
  });

  it("keeps full resolution while frames are only a little late, or at 60 per second", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(2);
    motion.move();
    expect(frames(motion, REFRESH * 1.1)).toBe(false);
    // A display with 120 Hz
    for (let i = 0; i < 5; i++) {
      expect(motion.frameDone(REFRESH, REFRESH, 1000 / 120)).toBe(false);
    }
    expect(motion.scale()).toBe(1);
  });

  it("raises the resolution only at the start of the next move", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(3);
    motion.move();
    frames(motion, 50);
    expect(motion.scale()).toBe(0.5);

    // Fast again: 6 ms with a quarter of the pixels would be 24 ms with all
    expect(frames(motion, 6)).toBe(false);
    expect(motion.scale()).toBe(0.5);

    motion.rest();
    motion.move();
    expect(motion.scale()).toBe(0.75);
    // What it takes now fits as calculated, so it stays there
    frames(motion, 24 * 0.75 ** 2);
    motion.rest();
    motion.move();
    expect(motion.scale()).toBe(0.75);
  });

  it("gets back to full resolution over a few moves, even if fewer pixels are not faster", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(2);
    motion.move();
    frames(motion, 200); // a stall while loading
    const scales = [];
    for (let i = 0; i < 5; i++) {
      motion.rest();
      motion.move();
      frames(motion, 10);
      scales.push(motion.scale());
    }
    expect(scales).toEqual([0.5, 0.625, 0.75, 0.875, 1]);
  });

  it("measures nothing at rest", () => {
    const motion = new MotionResolution();
    motion.setDevicePixelRatio(3);
    expect(frames(motion, 1000)).toBe(false);
    expect(motion.scale()).toBe(1);
  });
});
