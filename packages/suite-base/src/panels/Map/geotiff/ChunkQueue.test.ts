// SPDX-License-Identifier: MPL-2.0

import { ChunkQueue } from "./ChunkQueue";

describe("ChunkQueue", () => {
  it("runs the newest wanted job first, background work last, and drops unwanted jobs", async () => {
    const queue = new ChunkQueue(1);
    const order: string[] = [];
    const { promise: gate, resolve: open } = Promise.withResolvers<void>();
    const job = (name: string) => async () => {
      order.push(name);
    };
    const unwanted = new AbortController();
    const wanted = new AbortController().signal;

    const first = queue.run(async () => {
      await gate;
    });
    const jobs = [
      queue.run(job("background")),
      queue.run(job("older"), [wanted]),
      queue.run(job("newer"), [unwanted.signal, wanted]),
    ];
    const dropped = queue.run(job("dropped"), [unwanted.signal]);
    unwanted.abort();
    open();

    await expect(dropped).rejects.toThrow("No longer needed");
    await Promise.all([first, ...jobs]);
    expect(order).toEqual(["newer", "older", "background"]);
  });
});
