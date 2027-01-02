// SPDX-License-Identifier: MPL-2.0

import type * as THREE from "three/webgpu";

/** Queued partial uploads per buffer before falling back to one full upload */
const MAX_UPDATE_RANGES = 64;

/** Queues an upload of a part of `attribute` */
export function addRange(attribute: THREE.BufferAttribute, start: number, count: number): void {
  if (count <= 0) {
    return;
  }
  if (attribute.updateRanges.length >= MAX_UPDATE_RANGES) {
    // Not drawn for a while (hidden): upload it whole
    markWhole(attribute);
  } else {
    attribute.addUpdateRange(start, count);
    attribute.needsUpdate = true;
  }
}

/**
 * Queues a full upload as one range over the whole buffer, not as an empty range list: three
 * uploads only the listed ranges once there are any, so a later partial range would drop it.
 */
export function markWhole(attribute: THREE.BufferAttribute): void {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, attribute.array.length);
  attribute.needsUpdate = true;
}
