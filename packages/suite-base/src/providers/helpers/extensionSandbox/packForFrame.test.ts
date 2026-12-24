// SPDX-License-Identifier: MPL-2.0

import { LARGE_BUFFER_BYTES } from "./bufferCourier";
import { packForFrame } from "./packForFrame";

describe("packForFrame", () => {
  it("takes large buffers out and leaves the original value alone", () => {
    const image = new Uint8Array(LARGE_BUFFER_BYTES);
    const points = new Float32Array(LARGE_BUFFER_BYTES / 4);
    const message = { changes: { currentFrame: [{ message: { width: 2, data: image } }, points] } };
    const sendLarge = vi.fn().mockReturnValueOnce(7).mockReturnValueOnce(8);

    const { value, buffers } = packForFrame(message, sendLarge);

    expect(buffers).toEqual([
      { path: ["changes", "currentFrame", 0, "message", "data"], id: 7, type: "Uint8Array" },
      { path: ["changes", "currentFrame", 1], id: 8, type: "Float32Array" },
    ]);
    expect(value).toEqual({
      changes: { currentFrame: [{ message: { width: 2, data: undefined } }, undefined] },
    });
    expect(message.changes.currentFrame).toEqual([{ message: { width: 2, data: image } }, points]);
  });

  it("sends a buffer that occurs twice once", () => {
    const image = new Uint8Array(LARGE_BUFFER_BYTES);
    const sendLarge = vi.fn().mockReturnValue(3);

    const { buffers } = packForFrame({ a: image, b: image }, sendLarge);

    expect(sendLarge).toHaveBeenCalledTimes(1);
    expect(buffers.map(({ path, id }) => ({ path, id }))).toEqual([
      { path: ["a"], id: 3 },
      { path: ["b"], id: 3 },
    ]);
  });

  it("copies a small part out of a larger buffer and shares everything else", () => {
    const chunk = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const whole = new Uint8Array([9]);
    const untouched = { list: [1, 2], map: new Map(), whole };
    const message = { part: chunk.subarray(2, 4), untouched };

    const { value, buffers } = packForFrame(message, undefined);

    expect(value.part).toEqual(new Uint8Array([3, 4]));
    expect(value.part.buffer.byteLength).toBe(2);
    expect(value.untouched).toBe(untouched);
    expect(buffers).toEqual([]);
  });

  it("returns a value with nothing to pack as it is", () => {
    const message = { type: "theme", values: ["a"] };

    expect(packForFrame(message, undefined).value).toBe(message);
    expect(packForFrame(undefined, undefined).value).toBeUndefined();
  });
});
