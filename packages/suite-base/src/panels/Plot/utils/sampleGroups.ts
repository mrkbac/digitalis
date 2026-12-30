// SPDX-License-Identifier: MPL-2.0

/** Numbers stored per row: count, mean x, mean y, squared deviations, min, max, sample */
const STRIDE = 7;
const PAGE_ROWS = 1024;

/** What a row stands for: itself, or a group of samples thinned down to it */
export type SampleGroup = {
  /** Samples with a finite x and y; 0 for a gap */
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
  /** Only live rows get groups, so the pages of preloaded rows before them stay empty */
  #pages: (Float64Array | undefined)[] = [];
  #seed = 1;

  /** The group of row `i`, whose own point is (x, y) */
  public get(i: number, x: number, y: number): SampleGroup {
    const page = this.#pages[Math.floor(i / PAGE_ROWS)];
    const at = (i % PAGE_ROWS) * STRIDE;
    if (!page || page[at] === 0) {
      return {
        count: Number.isFinite(x) && Number.isFinite(y) ? 1 : 0,
        meanX: x,
        mean: y,
        squaredDeviations: 0,
        min: y,
        max: y,
        sample: y,
      };
    }
    return {
      count: page[at]!,
      meanX: page[at + 1]!,
      mean: page[at + 2]!,
      squaredDeviations: page[at + 3]!,
      min: page[at + 4]!,
      max: page[at + 5]!,
      sample: page[at + 6]!,
    };
  }

  /** Fold row `from` into row `to`. The rows' own points are read from the columns. */
  public merge(from: number, to: number, xs: Float64Array, ys: Float64Array): void {
    const a = this.get(to, xs[to]!, ys[to]!);
    const b = this.get(from, xs[from]!, ys[from]!);
    // `setX` can leave a group without a place on the x-axis
    if (b.count === 0 || !Number.isFinite(b.meanX)) {
      return;
    }
    if (a.count === 0 || !Number.isFinite(a.meanX)) {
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
    const page = (this.#pages[Math.floor(i / PAGE_ROWS)] ??= new Float64Array(PAGE_ROWS * STRIDE));
    const at = (i % PAGE_ROWS) * STRIDE;
    page[at] = group.count;
    page[at + 1] = group.meanX;
    page[at + 2] = group.mean;
    page[at + 3] = group.squaredDeviations;
    page[at + 4] = group.min;
    page[at + 5] = group.max;
    page[at + 6] = group.sample;
  }

  /** Row `i` got a new point */
  public clear(i: number): void {
    const page = this.#pages[Math.floor(i / PAGE_ROWS)];
    if (page) {
      page[(i % PAGE_ROWS) * STRIDE] = 0;
    }
  }

  public copyRow(from: number, to: number): void {
    this.copyFrom(this, from, to);
  }

  /** Take over the group of row `from` of `source` */
  public copyFrom(source: SampleGroups, from: number, to: number): void {
    const page = source.#pages[Math.floor(from / PAGE_ROWS)];
    if (!page || page[(from % PAGE_ROWS) * STRIDE] === 0) {
      this.clear(to);
    } else {
      this.#set(to, source.get(from, Number.NaN, Number.NaN));
    }
  }

  /** Rows [end, length) move to `start` */
  public remove(start: number, end: number, length: number): void {
    if (this.#pages.length > 0) {
      for (let i = end; i < length; i++) {
        this.copyRow(i, start + i - end);
      }
      this.truncate(start + length - end);
    }
  }

  /** Frees the memory of rows from `length` on. A new row there has to clear its group. */
  public truncate(length: number): void {
    const pages = Math.ceil(length / PAGE_ROWS);
    if (pages < this.#pages.length) {
      this.#pages.length = pages;
    }
  }

  /** The groups of rows [start, end), as rows from 0 on */
  public slice(start: number, end: number): SampleGroups {
    const out = new SampleGroups();
    if (this.#pages.length > 0) {
      for (let i = start; i < end; i++) {
        out.copyFrom(this, i, i - start);
      }
    }
    return out;
  }

  /** The point of row `i` moved to `x` */
  public setX(i: number, x: number): void {
    const page = this.#pages[Math.floor(i / PAGE_ROWS)];
    if (page) {
      page[(i % PAGE_ROWS) * STRIDE + 1] = x;
    }
  }

  /** Subtract `delta` from every x */
  public shiftX(delta: number): void {
    for (const page of this.#pages) {
      for (let at = 1; page && at < page.length; at += STRIDE) {
        page[at]! -= delta;
      }
    }
  }
}
