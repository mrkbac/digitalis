/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Immutable, MessageEvent } from "@digitalis/suite";
import { PreparedVideoFrameStatus } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/types";

import { GridRenderer, MAX_QUEUED_VIDEO_FRAMES } from "./GridRenderer";
import { makeTile } from "./types";

const decoded: number[] = [];
let decodesInTime = true;
let emitLateFrame: (timestampMicros: number) => void = () => {};
vi.mock("@digitalis/den/video", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  VideoPlayer: class {
    #initialized = false;
    public static IsSupported() {
      return true;
    }
    public lastVideoFrame = { clone: () => ({ close: () => {} }) };
    public on(name: string, listener: (timestampMicros: number) => void) {
      if (name === "lateFrame") {
        emitLateFrame = listener;
      }
    }
    public async init() {
      this.#initialized = true;
    }
    public isInitialized() {
      return this.#initialized;
    }
    public async decode(data: Uint8Array) {
      decoded.push(data[0]!);
      return decodesInTime ? { close: () => {} } : undefined;
    }
    public resetForSeek() {}
    public close() {}
  },
}));
vi.mock(
  "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/decodeImage",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    prepareVideoFrame: ({ data }: { data: Uint8Array }) => ({
      status: PreparedVideoFrameStatus.Ok,
      type: data[0] === 0 ? "key" : "delta",
      data,
      decoderConfig: {},
    }),
  }),
);

const KEY = [0, 0, 0, 1, 0x65, 0x88, 0x84, 0x21]; // H.264 IDR
const delta = (n: number) => [n, 0, 0, 1, 0x61, 0x88, 0x84, 0x21];
let sec = 0;
const frame = (data: number[]): Immutable<MessageEvent> => ({
  topic: "/video",
  schemaName: "foxglove.CompressedVideo",
  receiveTime: { sec: sec++, nsec: 0 },
  sizeInBytes: data.length,
  message: { format: "h264", data: new Uint8Array(data), timestamp: { sec, nsec: 0 } },
});
const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

it("keeps decoding a hidden video tile, so a stream without new keyframes isn't frozen", async () => {
  let onResize: ResizeObserverCallback = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public constructor(callback: ResizeObserverCallback) {
        onResize = callback;
      }
      public observe() {}
      public unobserve() {}
      public disconnect() {}
    },
  );
  const createImageBitmap = vi.fn(async () => ({ width: 4, height: 3, close: () => {} }));
  vi.stubGlobal("createImageBitmap", createImageBitmap);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });

  // Given a hidden (zero size) tile on a stream whose only keyframe is its first frame
  const renderer = new GridRenderer(() => {}, "");
  renderer.setTopics(["/video"], new Map());
  const canvas = document.createElement("canvas");
  canvas.width = 0;
  canvas.height = 0;
  const elements = {
    canvas,
    timestamp: document.createElement("div"),
    timeDifference: document.createElement("div"),
    status: document.createElement("div"),
  };
  renderer.attach("/video", elements, makeTile("/video"));
  renderer.setFrame([frame(KEY)]);
  await flush();

  // When more delta frames arrive than a tile could queue
  for (let i = 1; i <= MAX_QUEUED_VIDEO_FRAMES + 10; i++) {
    renderer.setFrame([frame(delta(i % 200))]);
    await flush();
  }
  // Then each was decoded, but none painted while hidden
  expect(decoded).toHaveLength(MAX_QUEUED_VIDEO_FRAMES + 11);
  expect(createImageBitmap).not.toHaveBeenCalled();

  // When the tile is shown, its newest frame is painted right away
  onResize(
    [{ target: canvas, contentRect: { width: 40, height: 30 } } as unknown as ResizeObserverEntry],
    {} as ResizeObserver,
  );
  await flush();
  expect(createImageBitmap).toHaveBeenCalledTimes(1);
  renderer.dispose();
});

it("paints a frame that arrives after its decode gave up waiting", async () => {
  decodesInTime = false;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public observe() {}
      public unobserve() {}
      public disconnect() {}
    },
  );
  const createImageBitmap = vi.fn(async () => ({ width: 4, height: 3, close: () => {} }));
  vi.stubGlobal("createImageBitmap", createImageBitmap);
  onTestFinished(() => {
    decodesInTime = true;
    vi.unstubAllGlobals();
  });
  const renderer = new GridRenderer(() => {}, "");
  renderer.setTopics(["/video"], new Map());
  const elements = {
    canvas: document.createElement("canvas"),
    timestamp: document.createElement("div"),
    timeDifference: document.createElement("div"),
    status: document.createElement("div"),
  };
  renderer.attach("/video", elements, makeTile("/video"));

  // Given a paused recording whose only requested frame is not decoded in time
  renderer.setFrame([frame(KEY)]);
  await flush();
  expect(createImageBitmap).not.toHaveBeenCalled();

  // When another frame arrives late it is ignored, but the requested one is painted
  emitLateFrame(1);
  await flush();
  expect(createImageBitmap).not.toHaveBeenCalled();
  emitLateFrame(0);
  await flush();
  expect(createImageBitmap).toHaveBeenCalledTimes(1);
  renderer.dispose();
});
