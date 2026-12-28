// SPDX-License-Identifier: MPL-2.0

/** Binary heap: `peek` and `pop` return the item that `compare` sorts first. */
export class Heap<T> {
  #items: T[] = [];
  #compare: (a: T, b: T) => number;

  public constructor(compare: (a: T, b: T) => number) {
    this.#compare = compare;
  }

  public isEmpty(): boolean {
    return this.#items.length === 0;
  }

  public peek(): T | undefined {
    return this.#items[0];
  }

  public push(item: T): void {
    const items = this.#items;
    let index = items.length;
    while (index > 0) {
      const parentIndex = (index - 1) >> 1;
      const parent = items[parentIndex]!;
      if (this.#compare(item, parent) >= 0) {
        break;
      }
      items[index] = parent;
      index = parentIndex;
    }
    items[index] = item;
  }

  public pop(): T | undefined {
    const first = this.#items[0];
    const last = this.#items.pop();
    if (this.#items.length > 0) {
      this.replace(last!);
    }
    return first;
  }

  /**
   * Put `item` in place of the first one, which is faster than `pop` and `push`. Also use it with
   * the first item itself after a change to its sort order.
   */
  public replace(item: T): void {
    const items = this.#items;
    const length = items.length;
    let index = 0;
    for (;;) {
      let childIndex = 2 * index + 1;
      if (childIndex >= length) {
        break;
      }
      const right = childIndex + 1;
      // `<=` as in heap-js, which this replaced: it decides the order of equal items
      if (right < length && this.#compare(items[right]!, items[childIndex]!) <= 0) {
        childIndex = right;
      }
      const child = items[childIndex]!;
      if (this.#compare(child, item) >= 0) {
        break;
      }
      items[index] = child;
      index = childIndex;
    }
    items[index] = item;
  }
}
