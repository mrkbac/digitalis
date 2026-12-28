// SPDX-License-Identifier: MPL-2.0

import { Heap } from "./Heap";

type Item = { key: number };

function createHeap(keys: number[]): Heap<Item> {
  const heap = new Heap<Item>((a, b) => a.key - b.key);
  for (const key of keys) {
    heap.push({ key });
  }
  return heap;
}

function drain(heap: Heap<Item>): number[] {
  const keys: number[] = [];
  while (!heap.isEmpty()) {
    keys.push(heap.pop()!.key);
  }
  return keys;
}

describe("Heap", () => {
  it("is empty at first", () => {
    const heap = createHeap([]);

    expect(heap.isEmpty()).toBe(true);
    expect(heap.peek()).toBeUndefined();
    expect(heap.pop()).toBeUndefined();
    expect(heap.isEmpty()).toBe(true);
  });

  it("pops items in order, including equal ones", () => {
    expect(drain(createHeap([5, 1, 4, 1, 3, 5, 2]))).toEqual([1, 1, 2, 3, 4, 5, 5]);
  });

  it("peeks without removing", () => {
    const heap = createHeap([2, 1]);

    expect(heap.peek()).toEqual({ key: 1 });
    expect(heap.peek()).toEqual({ key: 1 });
    expect(drain(heap)).toEqual([1, 2]);
  });

  it("replaces the first item", () => {
    const heap = createHeap([1, 2, 3]);

    heap.replace({ key: 4 });

    expect(drain(heap)).toEqual([2, 3, 4]);
  });

  it("moves the first item to its place after its key changed", () => {
    const heap = createHeap([1, 2, 3, 4]);
    const first = heap.peek()!;
    first.key = 3.5;

    heap.replace(first);

    expect(drain(heap)).toEqual([2, 3, 3.5, 4]);
  });

  it("matches a sorted array for random operations", () => {
    // A fixed sequence, so a failure can be repeated
    let seed = 1;
    const random = (max: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    const heap = createHeap([]);
    const sorted: number[] = [];
    const popped: (number | undefined)[] = [];
    const expected: (number | undefined)[] = [];

    for (let i = 0; i < 5000; i++) {
      const key = random(50);
      const operation = random(5);
      if (operation < 3) {
        heap.push({ key });
        sorted.push(key);
      } else if (operation === 3 && sorted.length > 0) {
        heap.replace({ key });
        sorted[0] = key;
      } else {
        popped.push(heap.pop()?.key);
        expected.push(sorted.shift());
      }
      sorted.sort((a, b) => a - b);
      expect(heap.peek()?.key).toBe(sorted[0]);
    }

    expect(popped).toEqual(expected);
  });
});
