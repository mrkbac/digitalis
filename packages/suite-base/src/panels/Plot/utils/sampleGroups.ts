// SPDX-License-Identifier: MPL-2.0

/** Numbers stored per row: count, mean x, mean y, squared deviations, min, max, sample */
const STRIDE = 7;

/** What a row stands for: itself, or a group of samples thinned down to it */
export type SampleGroup = {
  /** Samples with a finite value; 0 for a gap */
  count: number;
  meanX: number;
  mean: number;
  /** Sum of squared differences from the mean */
  squaredDeviations: number;
  min: number;
  max: number;
  /** One of the samples, each as likely as any other. The row's own value is an extreme one. */
  sample: number;
};

/**
 * Statistics of the samples that thinning folded into each row of a column, so results stay those of
 * every sample. Rows nothing was folded into take no entry: they stand for their own value.
 */
export class SampleGroups {
  #data = new Float64Array(0);
  #seed = 1;

  /** The group of row `i`, whose own point is (x, y) */
  public get(i: number, x: number, y: number): SampleGroup {
    const at = i * STRIDE;
    const count = this.#data[at] ?? 0;
    if (count === 0) {
      const isSample = Number.isFinite(y) && !Number.isNaN(x);
      return {
        count: isSample ? 1 : 0,
        meanX: x,
        mean: y,
        squaredDeviations: 0,
        min: y,
        max: y,
        sample: y,
      };
    }
    return {
      count,
      meanX: this.#data[at + 1]!,
      mean: this.#data[at + 2]!,
      squaredDeviations: this.#data[at + 3]!,
      min: this.#data[at + 4]!,
      max: this.#data[at + 5]!,
      sample: this.#data[at + 6]!,
    };
  }

  /** Fold row `from` into row `to`. The rows' own points are read from the columns. */
  public merge(from: number, to: number, xs: Float64Array, ys: Float64Array): void {
    const a = this.get(to, xs[to]!, ys[to]!);
    const b = this.get(from, xs[from]!, ys[from]!);
    if (b.count === 0) {
      return;
    }
    if (a.count === 0) {
      this.#set(to, b);
      return;
    }
    const count = a.count + b.count;
    const delta = b.mean - a.mean;
    this.#seed = (this.#seed * 48271) % 2147483647;
    this.#set(to, {
      count,
      meanX: a.meanX + ((b.meanX - a.meanX) * b.count) / count,
      mean: a.mean + (delta * b.count) / count,
      squaredDeviations:
        a.squaredDeviations + b.squaredDeviations + (delta * delta * a.count * b.count) / count,
      min: Math.min(a.min, b.min),
      max: Math.max(a.max, b.max),
      sample: (this.#seed / 2147483647) * count < b.count ? b.sample : a.sample,
    });
  }

  #set(i: number, group: SampleGroup): void {
    const at = i * STRIDE;
    if (at + STRIDE > this.#data.length) {
      const next = new Float64Array(Math.max(1024, Math.ceil((i + 1) * 1.5)) * STRIDE);
      next.set(this.#data);
      this.#data = next;
    }
    this.#data[at] = group.count;
    this.#data[at + 1] = group.meanX;
    this.#data[at + 2] = group.mean;
    this.#data[at + 3] = group.squaredDeviations;
    this.#data[at + 4] = group.min;
    this.#data[at + 5] = group.max;
    this.#data[at + 6] = group.sample;
  }

  /** Row `i` got a new point */
  public clear(i: number): void {
    if (i * STRIDE < this.#data.length) {
      this.#data[i * STRIDE] = 0;
    }
  }

  public copyRow(from: number, to: number): void {
    this.copyFrom(this, from, to);
  }

  /** Rows from `end` on move to `start` */
  public remove(start: number, end: number): void {
    const data = this.#data;
    data.copyWithin(start * STRIDE, end * STRIDE);
    data.fill(0, Math.max(start * STRIDE, data.length - (end - start) * STRIDE));
  }

  /** The groups of rows [start, end), as rows from 0 on */
  public slice(start: number, end: number): SampleGroups {
    const out = new SampleGroups();
    out.#data = this.#data.slice(start * STRIDE, end * STRIDE);
    return out;
  }

  /** Take over the group of row `from` of `source` */
  public copyFrom(source: SampleGroups, from: number, to: number): void {
    if ((source.#data[from * STRIDE] ?? 0) === 0) {
      this.clear(to);
    } else {
      this.#set(to, source.get(from, Number.NaN, Number.NaN));
    }
  }

  /** The point of row `i` moved to `x` */
  public setX(i: number, x: number): void {
    if (i * STRIDE < this.#data.length) {
      this.#data[i * STRIDE + 1] = x;
    }
  }

  public shiftX(delta: number): void {
    for (let at = 1; at < this.#data.length; at += STRIDE) {
      this.#data[at]! -= delta;
    }
  }
}
