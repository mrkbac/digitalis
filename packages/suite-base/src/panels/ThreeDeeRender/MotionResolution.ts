// SPDX-License-Identifier: MPL-2.0

/** Scales are multiples of this, so small timing changes don't resize the canvas every frame */
const STEP = 1 / 8;
/** Frames judged together; one slow frame (e.g. a garbage collection) doesn't lower the scale */
const WINDOW = 3;
/** A frame is slow past this share of the refresh interval, and fast below the lower one */
const SLOW = 1;
const FAST = 0.5;

/**
 * Picks the resolution to draw at while the camera moves. A high-DPI phone draws 9x the pixels of
 * a pixel ratio of 1, and the point raster's per-pixel cost grows with the point footprint too, so
 * a scene that holds the refresh rate at rest can drop to a third of it while orbiting. When the
 * moving frames are slow, this lowers the pixel ratio (never below 1 CSS pixel) until they keep up,
 * and draws at full resolution again once the camera rests. The scale found is kept for the next
 * camera move, which then starts smooth.
 */
export class MotionResolution {
  /** Lowest scale: a pixel ratio of 1 */
  #minScale = 1;
  /** Scale while moving, kept across moves */
  #motionScale = 1;
  #moving = false;
  readonly #recent: number[] = [];

  /** `devicePixelRatio`: the full resolution; the scale never goes below 1 / devicePixelRatio */
  public setDevicePixelRatio(devicePixelRatio: number): void {
    this.#minScale = Math.min(1, 1 / devicePixelRatio);
    this.#motionScale = Math.max(this.#motionScale, this.#minScale);
  }

  /** Share of the device pixel ratio to draw the next frame at */
  public scale(): number {
    return this.#moving ? this.#motionScale : 1;
  }

  /** The camera moved; returns whether the scale changed */
  public move(): boolean {
    if (this.#moving) {
      return false;
    }
    this.#moving = true;
    this.#recent.length = 0;
    return this.#motionScale !== 1;
  }

  /** The camera came to rest; returns whether the scale changed */
  public rest(): boolean {
    if (!this.#moving) {
      return false;
    }
    this.#moving = false;
    return this.#motionScale !== 1;
  }

  /**
   * A frame drawn while moving took `frameMs` from the start of its draw until the GPU finished it,
   * and came `intervalMs` after the previous drawn frame; the display refreshes every `refreshMs`.
   * Returns whether the scale changed.
   */
  public frameDone(frameMs: number, intervalMs: number, refreshMs: number): boolean {
    if (!this.#moving) {
      return false;
    }
    // A frame that waited for input rather than for the GPU says nothing about its cost
    const cost = Math.min(frameMs, intervalMs);
    this.#recent.push(cost);
    if (this.#recent.length < WINDOW) {
      return false;
    }
    const sorted = [...this.#recent].sort((a, b) => a - b);
    const typical = sorted[Math.floor(WINDOW / 2)]!;
    this.#recent.length = 0;
    const old = this.#motionScale;
    if (typical > refreshMs * SLOW) {
      // Cost grows with the pixel count, the square of the scale
      const target = old * Math.sqrt((refreshMs * SLOW) / typical);
      this.#motionScale = Math.max(this.#minScale, Math.floor(target / STEP) * STEP);
    } else if (typical < refreshMs * FAST && old < 1) {
      this.#motionScale = Math.min(1, old + STEP);
    }
    if (this.#motionScale < this.#minScale) {
      this.#motionScale = this.#minScale;
    }
    return this.#motionScale !== old;
  }
}
