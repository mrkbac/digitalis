// SPDX-License-Identifier: MPL-2.0

import { KeptSources, type ScanSource, type SourceHolder } from "./ScanSource";

const source = (payload: ArrayBufferView): ScanSource => ({
  message: {},
  payload,
  pointDetails: () => undefined,
});

describe("KeptSources", () => {
  it("drops the messages kept longest once over its limit", () => {
    const kept = new KeptSources(100);
    const holders: SourceHolder[] = [{}, {}, {}];
    for (const holder of holders) {
      kept.keep(holder, source(new Uint8Array(40)));
    }
    expect(holders.map((holder) => holder.source != undefined)).toEqual([false, true, true]);
    expect(kept.bytes()).toBe(80);

    kept.release(holders[1]!);
    kept.release(holders[1]!);
    expect(kept.bytes()).toBe(40);
  });

  it("counts a buffer shared by several messages once, until the last one is gone", () => {
    const kept = new KeptSources(100);
    const buffer = new ArrayBuffer(60);
    const [a, b]: [SourceHolder, SourceHolder] = [{}, {}];
    kept.keep(a, source(new Uint8Array(buffer, 0, 30)));
    kept.keep(b, source(new Uint8Array(buffer, 30, 30)));
    expect(kept.bytes()).toBe(60);
    kept.release(a);
    expect(kept.bytes()).toBe(60);
    kept.release(b);
    expect(kept.bytes()).toBe(0);
  });

  it("does not keep a message that alone is over the limit", () => {
    const kept = new KeptSources(10);
    const holder: SourceHolder = {};
    kept.keep(holder, source(new Uint8Array(40)));
    expect(holder.source).toBeUndefined();
    expect(kept.bytes()).toBe(0);
  });
});
