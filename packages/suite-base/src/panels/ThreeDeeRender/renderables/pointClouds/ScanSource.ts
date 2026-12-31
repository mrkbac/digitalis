// SPDX-License-Identifier: MPL-2.0

import type { PointLayout } from "@digitalis/message-path";
import type { RosObject, RosValue } from "@digitalis/suite-base/players/types";

/** The message behind a scan, to look up what its points say beyond where they are */
export type ScanSource = {
  /** The message as recorded */
  message: RosObject;
  /** The array that makes up most of the message */
  payload: ArrayBufferView;
  /** Every value of one point */
  pointDetails: (index: number) => Record<string, RosValue> | undefined;
  /** The packed points, for filters */
  layout?: () => PointLayout;
};

/** Something that can do without its source: it is read again, or only positions are shown */
export type SourceHolder = { source?: ScanSource };

/** Enough for half a minute of a common lidar, and little next to the points drawn from them */
const MAX_KEPT_BYTES = 64 * 1024 * 1024;

/**
 * Bounds the memory of the messages kept for older scans: over the limit, the ones kept longest
 * lose theirs. Messages can be views of one large buffer, which counts once.
 */
export class KeptSources {
  readonly #maxBytes: number;
  readonly #holders = new Set<SourceHolder>();
  readonly #uses = new Map<ArrayBufferLike, number>();
  #bytes = 0;

  public constructor(maxBytes = MAX_KEPT_BYTES) {
    this.#maxBytes = maxBytes;
  }

  public keep(holder: SourceHolder, source: ScanSource): void {
    this.release(holder);
    const { buffer } = source.payload;
    const uses = this.#uses.get(buffer) ?? 0;
    this.#uses.set(buffer, uses + 1);
    if (uses === 0) {
      this.#bytes += buffer.byteLength;
    }
    holder.source = source;
    this.#holders.add(holder);
    for (const oldest of this.#holders) {
      if (this.#bytes <= this.#maxBytes) {
        break;
      }
      this.release(oldest);
    }
  }

  public release(holder: SourceHolder): void {
    if (!this.#holders.delete(holder) || !holder.source) {
      return;
    }
    const { buffer } = holder.source.payload;
    holder.source = undefined;
    const uses = this.#uses.get(buffer)! - 1;
    if (uses > 0) {
      this.#uses.set(buffer, uses);
    } else {
      this.#uses.delete(buffer);
      this.#bytes -= buffer.byteLength;
    }
  }

  /** Bytes held by the kept messages */
  public bytes(): number {
    return this.#bytes;
  }
}
