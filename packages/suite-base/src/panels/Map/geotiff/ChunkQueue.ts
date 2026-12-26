// SPDX-License-Identifier: MPL-2.0

type Job = { signals: AbortSignal[]; start: () => void; drop: () => void };

/**
 * Runs a limited number of jobs at a time: what the map waits for first, newest first (the view
 * may have moved on), then background work. Jobs nobody waits for any more are dropped.
 */
export class ChunkQueue {
  readonly #limit: number;
  #running = 0;
  #urgent: Job[] = [];
  #background: Job[] = [];

  public constructor(limit: number) {
    this.#limit = limit;
  }

  /** `signals` may get more entries while the job waits. Without signals, it is background work. */
  public async run<T>(work: () => Promise<T>, signals?: AbortSignal[]): Promise<T> {
    await new Promise<void>((resolve, reject) => {
      const job = {
        signals: signals ?? [],
        start: resolve,
        drop: () => {
          reject(new DOMException("No longer needed", "AbortError"));
        },
      };
      if (signals) {
        this.#urgent.push(job);
      } else {
        this.#background.push(job);
      }
      this.#next();
    });
    try {
      return await work();
    } finally {
      this.#running--;
      this.#next();
    }
  }

  #next(): void {
    while (this.#running < this.#limit) {
      const job = this.#urgent.pop() ?? this.#background.shift();
      if (!job) {
        return;
      }
      if (job.signals.length > 0 && job.signals.every((signal) => signal.aborted)) {
        job.drop();
        continue;
      }
      this.#running++;
      job.start();
    }
  }
}
