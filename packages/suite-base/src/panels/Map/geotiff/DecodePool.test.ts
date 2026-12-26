// SPDX-License-Identifier: MPL-2.0

import * as Comlink from "@foxglove/comlink";

import { DecodePool } from "./DecodePool";
import type { DecodeJob } from "./decodeChunk";

vi.mock("@foxglove/comlink", () => ({ wrap: vi.fn(), transfer: (value: unknown) => value }));

const JOB = { blocks: [] } as unknown as DecodeJob;

describe("DecodePool", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts workers only while all are busy, and reports a crash to waiting and later jobs", async () => {
    const workers: EventTarget[] = [];
    vi.stubGlobal("Worker", function createWorker() {
      const worker = new EventTarget();
      workers.push(worker);
      return worker;
    });
    let decode: () => Promise<unknown> = async () => "decoded";
    vi.mocked(Comlink.wrap).mockReturnValue({ decode: async () => await decode() } as never);
    const pool = new DecodePool(1);

    expect(await pool.decode(JOB)).toBe("decoded");
    expect(await pool.decode(JOB)).toBe("decoded");
    decode = async () => await new Promise(() => {});
    const waiting = pool.decode(JOB);
    workers[0]!.dispatchEvent(Object.assign(new Event("error"), { message: "crashed" }));

    await expect(waiting).rejects.toThrow("crashed");
    await expect(pool.decode(JOB)).rejects.toThrow("crashed");
    expect(workers).toHaveLength(1);
  });
});
