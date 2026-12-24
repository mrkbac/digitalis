// SPDX-License-Identifier: MPL-2.0

import { LARGE_BUFFER_BYTES } from "./bufferCourier";

/** Where a large buffer belongs in a message, and the id it arrives under on the frame's own port */
export type BufferAttachment = { path: (string | number)[]; id: number; type: string };

function isTypedArray(value: ArrayBufferView): value is Uint8Array {
  return !(value instanceof DataView);
}

/**
 * Make `value` cheap to post to a frame. Large buffers are taken out of it and sent with
 * `sendLarge`. A view of part of a larger buffer would be cloned with the whole buffer, so small
 * parts are copied out. Everything else is shared with `value`, which is not changed.
 */
export function packForFrame<T>(
  value: T,
  sendLarge: ((view: ArrayBufferView) => number) | undefined,
): { value: T; buffers: BufferAttachment[] } {
  const buffers: BufferAttachment[] = [];
  const path: BufferAttachment["path"] = [];
  /** A buffer that occurs twice is sent once */
  const sent = new Map<ArrayBufferView, number>();

  const pack = (item: object): unknown => {
    if (ArrayBuffer.isView(item)) {
      if (!isTypedArray(item)) {
        return item;
      }
      if (sendLarge && item.byteLength >= LARGE_BUFFER_BYTES) {
        const id = sent.get(item) ?? sendLarge(item);
        sent.set(item, id);
        buffers.push({ path: [...path], id, type: item[Symbol.toStringTag] });
        return undefined;
      }
      return item.byteLength < item.buffer.byteLength * 0.75 ? item.slice() : item;
    }
    const isArray = Array.isArray(item);
    // Arrays of numbers and the like can be long and hold nothing to pack
    if (item instanceof Map || (isArray && typeof item[0] !== "object")) {
      return item;
    }
    const source = item as Record<string | number, unknown>;
    let copy: Record<string | number, unknown> | undefined;
    const packKey = (key: string | number) => {
      const before = source[key];
      if (typeof before !== "object" || before == undefined) {
        return;
      }
      path.push(key);
      const after = pack(before);
      path.pop();
      if (after !== before) {
        copy ??= (isArray ? [...item] : { ...item }) as Record<string | number, unknown>;
        copy[key] = after;
      }
    };
    if (isArray) {
      for (let i = 0; i < item.length; i++) {
        packKey(i);
      }
    } else {
      for (const key in source) {
        packKey(key);
      }
    }
    return copy ?? item;
  };

  const packed = typeof value === "object" && value != undefined ? (pack(value) as T) : value;
  return { value: packed, buffers };
}
