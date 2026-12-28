// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

/**
 * Find the index of the next Annex B start code (0x000001 or 0x00000001) in
 * the given buffer, starting at the given offset. Shared between H.264 and
 * H.265 since both formats use the same Annex B framing.
 *
 * Returns `data.length` if no start code is found.
 */
export function findNextStartCode(data: Uint8Array, start: number): number {
  const { length } = data;
  // Look only at bytes that can be the final 1 of a start code: anything above 1 rules out the next
  // two positions as well, so most of the frame is never read.
  let i = start + 2;
  while (i < length - 1) {
    const byte = data[i]!;
    if (byte === 0) {
      i++;
      continue;
    }
    if (byte === 1 && data[i - 1] === 0 && data[i - 2] === 0) {
      return i - 2 > start && data[i - 3] === 0 ? i - 3 : i - 2;
    }
    i += 3;
  }
  // A 4-byte start code at the very end still counts, a 3-byte one does not
  return length - start >= 4 && annexBBoxSize(data.subarray(length - 4)) === 4
    ? length - 4
    : length;
}

/**
 * Find the index immediately after the next Annex B start code, i.e. the index
 * of the first byte of the NAL unit that follows. Returns `data.length` if no
 * start code is found.
 */
export function findNextStartCodeEnd(data: Uint8Array, start: number): number {
  const startCodeStart = findNextStartCode(data, start);
  if (startCodeStart === data.length) {
    return data.length;
  }
  return startCodeStart + (annexBBoxSize(data.subarray(startCodeStart)) ?? 3);
}

/**
 * Length of the Annex B start code at the beginning of `data` (3 for 0x000001, 4 for 0x00000001),
 * or undefined if `data` does not start with one (e.g. length-prefixed AVCC/HVCC).
 */
export function annexBBoxSize(data: Uint8Array): number | undefined {
  if (data.length < 4 || data[0] !== 0 || data[1] !== 0) {
    return undefined;
  }
  if (data[2] === 1) {
    return 3;
  }
  if (data[2] === 0 && data[3] === 1) {
    return 4;
  }
  return undefined;
}

/** Two-digit uppercase hex of a byte, as used in codec strings. */
export function byteToHex(val: number): string {
  return ("00" + val.toString(16)).slice(-2).toUpperCase();
}
