// SPDX-License-Identifier: MPL-2.0

/** Inclusive on both ends, in nanoseconds */
export type TimeSpan = { from: bigint; to: bigint };

/** A set of times, kept as spans in time order that neither overlap nor touch */
export class TimeSpans {
  #spans: TimeSpan[] = [];

  public add({ from, to }: TimeSpan): void {
    if (from > to) {
      return;
    }
    const before = this.#spans.filter((span) => span.to < from - 1n);
    const after = this.#spans.filter((span) => span.from > to + 1n);
    const joined = this.#spans.slice(before.length, this.#spans.length - after.length);
    const first = joined[0];
    const last = joined.at(-1);
    this.#spans = [
      ...before,
      {
        from: first && first.from < from ? first.from : from,
        to: last && last.to > to ? last.to : to,
      },
      ...after,
    ];
  }

  /** Forgets everything before `from` and after `to` */
  public clip({ from, to }: { from: bigint; to?: bigint }): void {
    if (
      this.#spans.length === 0 ||
      (this.#spans[0]!.from >= from && (to == undefined || this.#spans.at(-1)!.to <= to))
    ) {
      return;
    }
    this.#spans = this.#spans
      .map((span) => ({
        from: span.from < from ? from : span.from,
        to: to != undefined && span.to > to ? to : span.to,
      }))
      .filter((span) => span.from <= span.to);
  }

  /** The parts of `span` that aren't in the set */
  public missing({ from, to }: TimeSpan): TimeSpan[] {
    const missing: TimeSpan[] = [];
    let next = from;
    for (const span of this.#spans) {
      if (span.to < next) {
        continue;
      }
      if (span.from > to) {
        break;
      }
      if (span.from > next) {
        missing.push({ from: next, to: span.from - 1n });
      }
      next = span.to + 1n;
    }
    if (next <= to) {
      missing.push({ from: next, to });
    }
    return missing;
  }

  /** Total length of the spans */
  public duration(): bigint {
    return this.#spans.reduce((sum, { from, to }) => sum + (to - from + 1n), 0n);
  }
}
