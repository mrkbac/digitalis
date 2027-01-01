// SPDX-License-Identifier: MPL-2.0

/** Scales are multiples of this, so small timing changes don't resize the canvas every frame */
const STEP = 1 / 8;
/** Frames judged together, so that a few slow ones (e.g. a garbage collection) don't lower the scale */
const WINDOW = 5;
/** A display may refresh faster, but full resolution at 60 frames per second looks better */
const MIN_FRAME_MS = 1000 / 60;
/** Frames are slow past this many times the wanted interval: they are never exactly on time */
const TOLERANCE = 1.25;
/** Frames this much faster than wanted stay in time with the pixels of one more step */
const SPARE = 0.7;

/**
 * Picks the resolution to draw at while the camera moves. A high-DPI phone draws 9x the pixels of
 * a pixel ratio of 1, and the point raster's per-pixel cost grows with the point footprint too, so
 * a scene that holds the refresh rate at rest can drop to a third of it while orbiting. When the
 * moving frames are slow, this lowers the pixel ratio (never below 1 CSS pixel) until they keep up,
 * and draws at full resolution again once the camera rests. The scale found is kept for the next
 * camera move, which then starts smooth. Each change can be seen, so the scale never rises during a
 * move, only at the start of the next one.
 */
export class MotionResolution {
  /** Lowest scale: a pixel ratio of 1 */
  #minScale = 1;
  /** Scale while moving, kept across moves */
  #motionScale = 1;
  #moving = false;
  readonly #recent: number[] = [];
  /** What frames typically cost at full resolution, going by the last ones judged */
  #fullCost: number | undefined;
  #frameGoal = MIN_FRAME_MS;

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
    if (this.#fullCost != undefined) {
      // Part of the cost doesn't depend on the pixels, so it can be less than calculated
      const hasSpare = this.#fullCost * this.#motionScale ** 2 <= this.#frameGoal * SPARE;
      const next = hasSpare ? Math.min(1, this.#motionScale + STEP) : this.#motionScale;
      this.#motionScale = Math.max(next, this.#scaleFor(this.#fullCost));
      this.#fullCost = undefined;
    }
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
    this.#recent.push(Math.min(frameMs, intervalMs));
    if (this.#recent.length < WINDOW) {
      return false;
    }
    const typical = this.#recent.toSorted((a, b) => a - b)[WINDOW >> 1]!;
    this.#recent.length = 0;
    this.#frameGoal = Math.max(refreshMs, MIN_FRAME_MS);
    // Cost grows with the pixel count, the square of the scale
    this.#fullCost = typical / this.#motionScale ** 2;
    if (typical <= this.#frameGoal * TOLERANCE) {
      return false;
    }
    const old = this.#motionScale;
    this.#motionScale = Math.min(old, this.#scaleFor(this.#fullCost));
    return this.#motionScale !== old;
  }

  /** The scale to draw frames in time that would take `fullCost` at full resolution */
  #scaleFor(fullCost: number): number {
    const scale = Math.floor(Math.sqrt(this.#frameGoal / fullCost) / STEP) * STEP;
    return Math.max(this.#minScale, Math.min(1, scale));
  }
}
