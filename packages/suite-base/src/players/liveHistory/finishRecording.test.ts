// SPDX-License-Identifier: MPL-2.0

import {
  BlobReadable,
  type McapTypes,
  McapWriter,
  TempBuffer,
  McapIndexedReader,
} from "@digitalis/mcap-core";
import { loadRewriteChunkDeps } from "@digitalis/mcap-support";

import { zstdIfSmaller } from "./compressChunk";
import { endsLikeFinishedMcap, finishRecording } from "./finishRecording";

const MESSAGES = 20;

/** As the recorder writes it: compressed chunks and metadata, here with four messages a chunk. */
async function record({ finish }: { finish: boolean }): Promise<Uint8Array<ArrayBuffer>> {
  const { compressZstd } = await loadRewriteChunkDeps();
  const buffer = new TempBuffer();
  const writer = new McapWriter({
    writable: buffer,
    chunkSize: 4000,
    compressChunk: zstdIfSmaller(compressZstd),
  });
  await writer.start({ profile: "ros2", library: "test" });
  await writer.addMetadata({ name: "source", metadata: new Map([["url", "ws://robot.local"]]) });
  const schemaId = await writer.registerSchema({
    name: "test",
    encoding: "jsonschema",
    data: new TextEncoder().encode("{}"),
  });
  const channels: number[] = [];
  for (const topic of ["/a", "/b", "/late"]) {
    channels.push(
      await writer.registerChannel({
        topic,
        schemaId,
        messageEncoding: "json",
        metadata: new Map(),
      }),
    );
  }
  for (let i = 0; i < MESSAGES; i++) {
    await writer.addMessage({
      channelId: channels[i === MESSAGES - 1 ? 2 : i % 2]!,
      sequence: i,
      logTime: BigInt(i + 1),
      publishTime: BigInt(i + 1),
      data: new Uint8Array(1000).fill(i),
    });
  }
  await writer.flushChunk();
  if (finish) {
    await writer.end();
  }
  return buffer.get().slice();
}

/** A file handle whose writes land when the writable closes, like the browser's swap file. */
function fakeFile(initial: Uint8Array<ArrayBuffer>) {
  const state = { bytes: initial, writes: 0, aborted: 0, lastModified: 1 };
  const handle = {
    getFile: async () =>
      new File([state.bytes], "live-x.mcap", { lastModified: state.lastModified }),
    createWritable: async (options?: FileSystemCreateWritableOptions) => {
      let copy = options?.keepExistingData === true ? state.bytes.slice() : new Uint8Array();
      return {
        truncate: async (size: number) => {
          copy = copy.slice(0, size);
        },
        write: async ({ position, data }: { position: number; data: Uint8Array }) => {
          const next = new Uint8Array(Math.max(copy.length, position + data.length));
          next.set(copy);
          next.set(data, position);
          copy = next;
        },
        close: async () => {
          state.bytes = copy;
          state.writes++;
        },
        abort: async () => {
          state.aborted++;
        },
      } as unknown as FileSystemWritableFileStream;
    },
  };
  return { state, handle };
}

async function readAll(bytes: Uint8Array<ArrayBuffer>) {
  const { decompressHandlers } = await loadRewriteChunkDeps();
  const readable: McapTypes.IReadable = new BlobReadable(new Blob([bytes]));
  const reader = await McapIndexedReader.Initialize({ readable, decompressHandlers });
  const values: number[] = [];
  for await (const message of reader.readMessages()) {
    values.push(message.data[0]!);
  }
  return { reader, values };
}

const ALL = Array.from({ length: MESSAGES }, (_unused, i) => i);

describe("finishRecording", () => {
  it("adds the summary to a recording that was never finished", async () => {
    const original = await record({ finish: false });
    const { state, handle } = fakeFile(original);

    await expect(finishRecording(handle)).resolves.toBe(true);

    // What was recorded is untouched
    expect(state.bytes.subarray(0, original.length)).toEqual(original);
    const { reader, values } = await readAll(state.bytes);
    expect(values).toEqual(ALL);
    // The index points at the message indexes the recorder wrote, like the finished file's
    const { reader: reference } = await readAll(await record({ finish: true }));
    expect(reader.chunkIndexes).toEqual(reference.chunkIndexes);
    expect(reader.statistics).toEqual(reference.statistics);
    expect(reader.metadataIndexes).toEqual(reference.metadataIndexes);
    expect([...reader.channelsById]).toEqual([...reference.channelsById]);
    // Nothing left to do
    await expect(finishRecording(handle)).resolves.toBe(false);
    expect(state.writes).toBe(1);
  });

  it("keeps every complete chunk wherever the file is cut off", async () => {
    const full = await record({ finish: true });
    const { reader } = await readAll(full);
    const chunks = reader.chunkIndexes.map((chunk) => ({
      end: Number(chunk.chunkStartOffset + chunk.chunkLength),
      from: Number(chunk.messageStartTime) - 1,
      to: Number(chunk.messageEndTime),
    }));
    // Every byte from inside the second to last chunk's end to the end of the file
    for (let size = chunks.at(-2)!.end - 3; size < full.length; size++) {
      const { state, handle } = fakeFile(full.slice(0, size));
      if (!(await finishRecording(handle))) {
        throw new Error(`Not finished when cut off at ${size}`);
      }
      const kept = chunks.filter((chunk) => chunk.end <= size).at(-1)!;
      const { values } = await readAll(state.bytes);
      expect(values).toEqual(ALL.slice(0, kept.to));
    }
  });

  it("leaves a finished recording alone", async () => {
    const { state, handle } = fakeFile(await record({ finish: true }));
    await expect(finishRecording(handle)).resolves.toBe(false);
    expect(state.writes).toBe(0);
  });

  it("leaves a recording with other damage alone", async () => {
    const bytes = await record({ finish: false });
    const { reader } = await readAll(await record({ finish: true }));
    const second = reader.chunkIndexes[1]!;
    bytes[Number(second.chunkStartOffset + second.chunkLength) - 20]! ^= 0xff;
    const { state, handle } = fakeFile(bytes);
    await expect(finishRecording(handle)).resolves.toBe(false);
    expect(state.writes).toBe(0);
  });

  it("leaves a recording alone when intact chunks follow the damage", async () => {
    const bytes = await record({ finish: false });
    const { reader } = await readAll(await record({ finish: true }));
    const at = Number(reader.chunkIndexes[1]!.chunkStartOffset);
    for (const damage of [
      new Uint8Array(20), // a hole
      new Uint8Array([6, 0, 0, 0, 0, 0, 0, 0, 0x7f]), // a chunk with a damaged length
      new Uint8Array([6, 0, 0, 1, 0, 0, 0, 0, 0]), // one that could be of a cut-off chunk
      new Uint8Array([0x0f]), // passes for the end of the data
      new Uint8Array([0x0f, 4, 0, 0, 0, 0, 0, 0, 0]), // even with a fitting length
      new Uint8Array([0x02]), // passes for the footer
    ]) {
      const damaged = bytes.slice();
      damaged.set(damage, at);
      const { state, handle } = fakeFile(damaged);
      await expect(finishRecording(handle)).resolves.toBe(false);
      expect(state.writes).toBe(0);
    }
  });

  it("leaves a recording alone when a damaged length reaches over chunks into reserved space", async () => {
    const { reader } = await readAll(await record({ finish: true }));
    const chunk = reader.chunkIndexes[1]!;
    const lengths = [chunk.chunkStartOffset, [...chunk.messageIndexOffsets.values()][0]!];
    for (const at of lengths) {
      const bytes = new Uint8Array(
        await new Blob([await record({ finish: false }), new Uint8Array(100_000)]).arrayBuffer(),
      );
      bytes[Number(at) + 3]! ^= 1; // 64 KiB longer
      const { state, handle } = fakeFile(bytes);
      await expect(finishRecording(handle)).resolves.toBe(false);
      expect(state.writes).toBe(0);
    }
  });

  it("drops zeros that were reserved behind the last record", async () => {
    const bytes = await record({ finish: false });
    const { state, handle } = fakeFile(
      new Uint8Array(await new Blob([bytes, new Uint8Array(500)]).arrayBuffer()),
    );
    await expect(finishRecording(handle)).resolves.toBe(true);
    expect((await readAll(state.bytes)).values).toEqual(ALL);
  });

  it("leaves a recording alone when much of it can't be read", async () => {
    const bytes = await record({ finish: false });
    const { handle, state } = fakeFile(
      new Uint8Array(await new Blob([bytes, new Uint8Array(2 * 1024 * 1024)]).arrayBuffer()),
    );
    await expect(finishRecording(handle)).resolves.toBe(false);
    expect(state.writes).toBe(0);
  });

  it("writes nothing when the recording changes meanwhile", async () => {
    const bytes = await record({ finish: false });
    const { handle, state } = fakeFile(bytes);
    const createWritable = async (options?: FileSystemCreateWritableOptions) => {
      state.lastModified++;
      return await handle.createWritable(options);
    };
    await expect(finishRecording({ ...handle, createWritable })).rejects.toThrow("changed");
    expect(state).toMatchObject({ writes: 0, aborted: 1 });
    expect(state.bytes).toBe(bytes);
  });
});

describe("endsLikeFinishedMcap", () => {
  it("tells a finished file from a cut-off one and from a bare magic", async () => {
    const full = await record({ finish: true });
    await expect(endsLikeFinishedMcap(new Blob([full]))).resolves.toBe(true);
    await expect(endsLikeFinishedMcap(new Blob([full.slice(0, -1)]))).resolves.toBe(false);
    await expect(endsLikeFinishedMcap(new Blob([full.slice(0, 8)]))).resolves.toBe(false);
  });
});
