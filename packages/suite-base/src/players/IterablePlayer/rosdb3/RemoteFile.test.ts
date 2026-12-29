// SPDX-License-Identifier: MPL-2.0

import { BLOCK_SIZE, BlockCachedFile } from "./BlockCachedFile";
import { RemoteFile } from "./RemoteFile";

describe("RemoteFile", () => {
  const bytes = new Uint8Array(BLOCK_SIZE + 10).map((_, i) => i % 251);
  const ranges: string[] = [];
  const open = vi.fn();
  let status: number;

  beforeEach(() => {
    status = 206;
    ranges.length = 0;
    vi.stubGlobal("FileReaderSync", vi.fn());
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(new Uint8Array(1), {
            status: 206,
            headers: { "content-range": `bytes 0-0/${bytes.byteLength}` },
          }),
      ),
    );
    vi.stubGlobal(
      "XMLHttpRequest",
      class {
        public status = 0;
        public response: ArrayBuffer | undefined;
        #range = "";
        public open = open;
        public setRequestHeader(_name: string, value: string) {
          this.#range = value;
        }
        public send() {
          ranges.push(this.#range);
          const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(this.#range)!;
          this.status = status;
          this.response = bytes.slice(Number(start), Number(end) + 1).buffer;
        }
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads blocks with range requests", async () => {
    const file = new BlockCachedFile(await RemoteFile.open("https://example.com/a.db3"));
    expect(file.size).toBe(bytes.byteLength);
    const out = new Uint8Array(20);
    expect(file.readInto(out, BLOCK_SIZE - 5)).toBe(15);
    expect(out.subarray(0, 15)).toEqual(bytes.subarray(BLOCK_SIZE - 5));
    expect(open).toHaveBeenCalledWith("GET", "https://example.com/a.db3", false);
    expect(ranges).toEqual([
      `bytes=0-${BLOCK_SIZE - 1}`,
      `bytes=${BLOCK_SIZE}-${bytes.byteLength - 1}`,
    ]);
  });

  it("fails when the server stops answering ranges", async () => {
    const file = await RemoteFile.open("https://example.com/a.db3");
    status = 200;
    expect(() => file.read(0, 5)).toThrow("Status code: 200");
  });
});
