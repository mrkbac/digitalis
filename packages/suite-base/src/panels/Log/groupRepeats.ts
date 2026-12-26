// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import { indexOfItem } from "./timeIndex";
import { NormalizedLogMessage } from "./types";

/** Whether two messages show the same line, apart from their time. */
function isRepeat(a: NormalizedLogMessage, b: NormalizedLogMessage): boolean {
  return a.level === b.level && a.name === b.name && a.message === b.message;
}

/** Index of the first message of each run of identical messages. */
export function findGroupStarts(items: readonly NormalizedLogMessage[]): number[] {
  const starts: number[] = [];
  for (let i = 0; i < items.length; i++) {
    if (i === 0 || !isRepeat(items[i - 1]!, items[i]!)) {
      starts.push(i);
    }
  }
  return starts;
}

/** The rows of the list: every message, or one per group plus all messages of expanded groups. */
export class LogRows {
  public readonly count: number;
  readonly #itemCount: number;
  readonly #groupStarts: readonly number[] | undefined;
  readonly #expanded = new Set<number>();
  /** Item index of each row, ascending; undefined when every message has its row */
  readonly #rowItems: readonly number[] | undefined;

  /**
   * @param groupStarts from {@link findGroupStarts}, or undefined to give every message a row
   * @param expanded any one message of each expanded group
   */
  public constructor(
    items: readonly NormalizedLogMessage[],
    groupStarts?: readonly number[],
    expanded: readonly NormalizedLogMessage[] = [],
  ) {
    this.#itemCount = items.length;
    this.#groupStarts = groupStarts;
    for (const item of expanded) {
      const index = indexOfItem(items, item);
      if (groupStarts && index !== -1) {
        this.#expanded.add(this.groupOf(index).start);
      }
    }
    if (groupStarts && this.#expanded.size > 0) {
      this.#rowItems = groupStarts.flatMap((start) =>
        this.#expanded.has(start) ? _.range(start, this.groupOf(start).end) : start,
      );
    } else {
      this.#rowItems = groupStarts;
    }
    this.count = this.#rowItems?.length ?? items.length;
  }

  /** Index of the message a row shows. */
  public itemIndex(row: number): number {
    return this.#rowItems?.[row] ?? row;
  }

  /** The row that shows a message, itself or as part of its group. */
  public rowOf(itemIndex: number): number {
    return this.#rowItems ? _.sortedLastIndex(this.#rowItems, itemIndex) - 1 : itemIndex;
  }

  /** The group of a message: item indices from `start` up to, not including, `end`. */
  public groupOf(itemIndex: number): { start: number; end: number; isExpanded: boolean } {
    if (!this.#groupStarts) {
      return { start: itemIndex, end: itemIndex + 1, isExpanded: false };
    }
    const next = _.sortedLastIndex(this.#groupStarts, itemIndex);
    const start = this.#groupStarts[next - 1] ?? 0;
    return {
      start,
      end: this.#groupStarts[next] ?? this.#itemCount,
      isExpanded: this.#expanded.has(start),
    };
  }
}
