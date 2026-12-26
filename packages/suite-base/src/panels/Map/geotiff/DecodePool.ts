// SPDX-License-Identifier: MPL-2.0

import * as Comlink from "@foxglove/comlink";

import type { DecodedChunk, DecodeJob } from "./decodeChunk";

type PoolWorker = {
  remote: Comlink.Remote<DecodeService>;
  busy: number;
  /** Rejects if the worker's script can't be loaded or crashes. */
  failed: Promise<never>;
};

type DecodeService = typeof import("./decode.worker")["service"];

/** Decodes chunks on several threads. */
export class DecodePool {
  readonly #workers: PoolWorker[] = [];
  readonly #size: number;

  public constructor(size: number) {
    this.#size = size;
  }

  public async decode(job: DecodeJob): Promise<DecodedChunk> {
    let worker = this.#workers.find(({ busy }) => busy === 0);
    if (!worker && this.#workers.length < this.#size) {
      worker = startWorker();
      this.#workers.push(worker);
    }
    worker ??= this.#workers.reduce((a, b) => (b.busy < a.busy ? b : a));
    worker.busy++;
    try {
      const planes = job.blocks.flatMap((block) => block.planes);
      const decoded = worker.remote.decode(Comlink.transfer(job, planes));
      return await Promise.race([decoded, worker.failed]);
    } finally {
      worker.busy--;
    }
  }
}

function startWorker(): PoolWorker {
  const worker = new Worker(new URL("./decode.worker", import.meta.url));
  const { promise: failed, reject } = Promise.withResolvers<never>();
  failed.catch(() => {}); // Reported by the decodes that wait for the worker
  worker.addEventListener("error", (event) => {
    reject(new Error(`GeoTIFF decoder failed: ${event.message}`));
  });
  return { remote: Comlink.wrap<DecodeService>(worker), busy: 0, failed };
}
