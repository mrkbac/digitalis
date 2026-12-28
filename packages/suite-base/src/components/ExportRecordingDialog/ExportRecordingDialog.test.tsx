/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";
import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";

import { ExportRecordingDialog } from "./ExportRecordingDialog";
import { ExportReadable } from "./exportRecording";
import { createTrimStore, TrimStoreContext } from "./trimStore";

vi.mock("./exportRecording", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./exportRecording")>()),
  // No workers in jsdom; nothing is exported here
  createChunkWorkerPool: () => ({
    concurrency: 1,
    processChunk: async () => undefined,
    terminate: () => {},
  }),
}));

/** "/tf_static" at t=0 and "/a" at t=0..9. */
async function staticTransformRecording(): Promise<TempBuffer> {
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer, chunkSize: 50 });
  await writer.start({ profile: "ros2", library: "test" });
  const schemaId = await writer.registerSchema({
    name: "tf2_msgs/TFMessage",
    encoding: "ros2msg",
    data: new Uint8Array(),
  });
  const register = async (topic: string) =>
    await writer.registerChannel({
      topic,
      schemaId,
      messageEncoding: "cdr",
      metadata: new Map(),
    });
  const tfStatic = await register("/tf_static");
  const data = await register("/a");
  for (let t = 0; t < 10; t++) {
    for (const channelId of t === 0 ? [tfStatic, data] : [data]) {
      await writer.addMessage({
        channelId,
        sequence: t,
        logTime: BigInt(t),
        publishTime: BigInt(t),
        data: new Uint8Array([t]),
      });
    }
  }
  await writer.end();
  return buffer;
}

function pendingReadable(): ExportReadable & { close: () => void } {
  return {
    size: async () => 1000n,
    // A read that never finishes, like an index scan over a slow connection
    read: async () => await new Promise<Uint8Array>(() => {}),
    close: vi.fn<() => void>(),
  };
}

describe("ExportRecordingDialog", () => {
  it("closes the readable when dismissed while it is still opening", async () => {
    const readable = pendingReadable();
    let signal: AbortSignal | undefined;
    const open = vi.fn(async (openSignal: AbortSignal) => {
      signal = openSignal;
      return readable;
    });
    const { unmount } = render(
      <ExportRecordingDialog
        source={{ name: "a.mcap", exactCounts: true, open }}
        onClose={() => {}}
      />,
    );
    await waitFor(() => {
      expect(open).toHaveBeenCalled();
    });
    unmount();
    expect(readable.close).toHaveBeenCalled();
    // Requests still opening the file are cancelled too
    expect(signal?.aborted).toBe(true);
  });

  it("closes the readable when the file can't be opened", async () => {
    const readable: ExportReadable & { close: () => void } = {
      size: async () => 4n,
      read: async () => new Uint8Array([1, 2, 3, 4]),
      close: vi.fn<() => void>(),
    };
    render(
      <ExportRecordingDialog
        source={{ name: "a.mcap", exactCounts: true, open: async () => readable }}
        onClose={() => {}}
      />,
    );
    await waitFor(() => {
      expect(readable.close).toHaveBeenCalled();
    });
  });

  it("counts and allows exporting static transforms from before a trimmed start", async () => {
    const buffer = await staticTransformRecording();
    const trimStore = createTrimStore();
    trimStore.getState().setRange(5n, 7n);
    render(
      <MockMessagePipelineProvider>
        <TrimStoreContext.Provider value={trimStore}>
          <ExportRecordingDialog
            source={{
              name: "a.mcap",
              exactCounts: true,
              open: async () => buffer,
            }}
            onClose={() => {}}
          />
        </TrimStoreContext.Provider>
      </MockMessagePipelineProvider>,
    );
    // Exact counts: /a has 3 messages in range, /tf_static's one is carried to the start
    await screen.findByText(/\b4 of 11 messages/);
    fireEvent.click(screen.getByRole("checkbox", { name: "/a" }));
    await screen.findByText(/\b1 of 11 messages/);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Export" }).disabled).toBe(false);
  });
});
