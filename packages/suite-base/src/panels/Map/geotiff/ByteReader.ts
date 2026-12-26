// SPDX-License-Identifier: MPL-2.0

export type FetchRange = (offset: number, length: number) => Promise<ArrayBuffer>;

/** Reads this close together share a request: fetching the gap costs less than a round trip. */
const MAX_GAP_BYTES = 32 * 1024;
const MAX_REQUEST_BYTES = 4 * 1024 * 1024;

type Read = {
  offset: number;
  length: number;
  resolve: (data: ArrayBuffer) => void;
  reject: (error: unknown) => void;
};

/** Reads parts of a file, joining neighboring reads made at the same time into one request. */
export class ByteReader {
  readonly #fetchRange: FetchRange;
  #pending: Read[] = [];

  public constructor(fetchRange: FetchRange) {
    this.#fetchRange = fetchRange;
  }

  public async read(offset: number, length: number): Promise<ArrayBuffer> {
    return await new Promise((resolve, reject) => {
      if (this.#pending.length === 0) {
        // After every read that is started in this turn of the event loop
        setTimeout(() => {
          this.#flush();
        }, 0);
      }
      this.#pending.push({ offset, length, resolve, reject });
    });
  }

  #flush(): void {
    const reads = this.#pending.sort((a, b) => a.offset - b.offset);
    this.#pending = [];
    let group: Read[] = [];
    let end = 0;
    for (const read of reads) {
      const start = group[0]?.offset ?? read.offset;
      if (
        group.length > 0 &&
        (read.offset - end > MAX_GAP_BYTES || read.offset + read.length - start > MAX_REQUEST_BYTES)
      ) {
        void this.#fetchGroup(group, end);
        group = [];
        end = 0;
      }
      group.push(read);
      end = Math.max(end, read.offset + read.length);
    }
    void this.#fetchGroup(group, end);
  }

  async #fetchGroup(group: readonly Read[], end: number): Promise<void> {
    const start = group[0]!.offset;
    try {
      const data = await this.#fetchRange(start, end - start);
      for (const { offset, length, resolve } of group) {
        const isWhole = group.length === 1 && data.byteLength === length;
        resolve(isWhole ? data : data.slice(offset - start, offset - start + length));
      }
    } catch (error) {
      for (const { reject } of group) {
        reject(error);
      }
    }
  }
}
