// SPDX-License-Identifier: MPL-2.0

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

import {
  decodeMessagePage,
  type MessagePageRequest,
  readMessagePages,
} from "../packages/suite-base/src/players/IterablePlayer/Mcap/messagePages";
import { openMessages } from "./messages";
import { Server } from "./server";

const loadLz4 = async () => () => {
  throw new Error("Not compressed with LZ4");
};

describe("openMessages", () => {
  let folder: string;
  let file: string;
  let messages: Awaited<ReturnType<typeof openMessages>>;

  beforeEach(async () => {
    folder = await fs.mkdtemp(path.join(os.tmpdir(), "digitalis-messages-"));
    file = path.join(folder, "example.mcap");
    const buffer = new TempBuffer();
    const writer = new McapWriter({ writable: buffer, chunkSize: 300 * 1024 });
    await writer.start({ library: "", profile: "" });
    const [imu, lidar] = await Promise.all(
      ["/IMU_TOP", "/LIDAR_TOP"].map(
        async (topic) =>
          await writer.registerChannel({
            topic,
            schemaId: 0,
            messageEncoding: "json",
            metadata: new Map(),
          }),
      ),
    );
    // Three IMU messages share each time, so pages also end between equal times
    for (let i = 0; i < 12; i++) {
      const logTime = BigInt(Math.floor(i / 3));
      await writer.addMessage({
        channelId: imu!,
        sequence: i,
        logTime,
        publishTime: logTime + 100n,
        data: new Uint8Array(100 * 1024).fill(i),
      });
      await writer.addMessage({
        channelId: lidar!,
        sequence: 100 + i,
        logTime,
        publishTime: logTime,
        data: new Uint8Array(200 * 1024),
      });
    }
    await writer.end();
    await fs.writeFile(file, buffer.get());
    messages = await openMessages(file, loadLz4);
  });

  afterEach(async () => {
    await messages.close();
    await fs.rm(folder, { recursive: true });
  });

  it("sends every message of the wanted topic once, over several pages", async () => {
    const fetchPage = vi.fn(async (request: MessagePageRequest) => await messages.page(request));
    const read = await Array.fromAsync(readMessagePages({ topics: ["/IMU_TOP"] }, fetchPage));

    expect(read.map(({ sequence }) => sequence)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(read.map(({ logTime }) => Number(logTime))).toEqual([
      0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3,
    ]);
    expect(read[4]).toMatchObject({ type: "Message", publishTime: 101n });
    expect(read[4]!.data).toEqual(new Uint8Array(100 * 1024).fill(4));
    expect(new Set(read.map(({ recordOffset }) => recordOffset)).size).toBe(12);
    // 3 messages fill the first page of 256 KB, the second has room for all others
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(fetchPage.mock.calls[1]![0]).toMatchObject({ startingAt: "0", skip: 3 });
  });

  it("reads backwards within a time range", async () => {
    const read = await Array.fromAsync(
      readMessagePages(
        { topics: ["/IMU_TOP"], startingAt: 1n, endingAt: 2n, reverse: true },
        async (request) => await messages.page(request),
      ),
    );

    expect(read.map(({ logTime }) => Number(logTime))).toEqual([2, 2, 2, 1, 1, 1]);
    expect(new Set(read.map(({ sequence }) => sequence))).toEqual(new Set([3, 4, 5, 6, 7, 8]));
  });

  it("asks for one message when only the latest one is needed", async () => {
    const fetchPage = vi.fn(async (request: MessagePageRequest) => await messages.page(request));
    const pages = readMessagePages(
      { topics: ["/LIDAR_TOP"], endingAt: 1n, reverse: true, single: true },
      fetchPage,
    );
    expect((await pages.next()).value).toMatchObject({ logTime: 1n });
    await pages.return();

    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage.mock.calls[0]![0].maxMessages).toBe(1);
  });

  it("refuses a page that was cut off", async () => {
    const page = await messages.page({ topics: ["/IMU_TOP"], skip: 0, maxBytes: 1 });
    expect(() => decodeMessagePage(page.subarray(0, -1))).toThrow("incomplete page");
  });

  it.each(["zstd", "gzip"])("is served packed with %s", async (encoding) => {
    const server = new Server(
      folder,
      async (recording: string) => await openMessages(recording, loadLz4),
    );
    const base = `http://127.0.0.1:${await server.listen(0)}`;
    try {
      const response = await fetch(`${base}${server.add(file)}`, {
        method: "POST",
        headers: { "Accept-Encoding": encoding },
        body: JSON.stringify({ topics: ["/IMU_TOP"], skip: 0, maxBytes: 1 }),
      });

      expect(response.headers.get("content-encoding")).toBe(encoding);
      const { messages: read, done } = decodeMessagePage(
        new Uint8Array(await response.arrayBuffer()),
      );
      expect(read.map(({ sequence }) => sequence)).toEqual([0]);
      expect(done).toBe(false);
    } finally {
      server.close();
    }
  });

  it("answers with an error for a recording it can't read", async () => {
    await fs.writeFile(path.join(folder, "broken.mcap"), "0123456789");
    const server = new Server(
      folder,
      async (recording: string) => await openMessages(recording, loadLz4),
    );
    const base = `http://127.0.0.1:${await server.listen(0)}`;
    try {
      const route = server.add(path.join(folder, "broken.mcap"));
      const body = JSON.stringify({ topics: ["/IMU_TOP"], skip: 0, maxBytes: 1 });
      expect((await fetch(`${base}${route}`, { method: "POST", body })).status).toBe(500);
      // The app then reads the file itself
      expect((await fetch(`${base}${route}`)).status).toBe(200);
    } finally {
      server.close();
    }
  });

  it("reads a recording again after it changed on disk", async () => {
    const changing = path.join(folder, "changing.mcap");
    await fs.writeFile(changing, "not complete yet");
    const server = new Server(
      folder,
      async (recording: string) => await openMessages(recording, loadLz4),
    );
    const base = `http://127.0.0.1:${await server.listen(0)}`;
    try {
      const url = `${base}${server.add(changing)}`;
      const body = JSON.stringify({ topics: ["/IMU_TOP"], skip: 0, maxBytes: 1 });
      expect((await fetch(url, { method: "POST", body })).status).toBe(500);
      const headers = { "If-Match": (await fetch(url)).headers.get("etag")! };
      await fs.copyFile(file, changing);
      expect((await fetch(url, { method: "POST", body })).status).toBe(200);
      // An app that opened the earlier version must not get messages of the new one
      expect((await fetch(url, { method: "POST", headers, body })).status).toBe(412);
    } finally {
      server.close();
    }
  });

  it("stops the page on its way when the reader stops", async () => {
    const signals: AbortSignal[] = [];
    const pages = readMessagePages({ topics: ["/IMU_TOP"] }, async (request, signal) => {
      signals.push(signal);
      return await messages.page(request);
    });
    await pages.next();
    await pages.return();
    expect(signals).toHaveLength(2);
    expect(signals[1]!.aborted).toBe(true);
  });
});
