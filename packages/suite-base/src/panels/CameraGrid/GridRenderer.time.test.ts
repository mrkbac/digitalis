/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { Immutable, MessageEvent } from "@digitalis/suite";

import { GridRenderer, formatTimeDifference } from "./GridRenderer";
import { makeTile } from "./types";

vi.mock(
  "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/decodeImage",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    decodeCompressedImageToBitmap: async () => ({ width: 4, height: 3, close: () => {} }),
  }),
);

const image = (topic: string, sec: number, nsec: number): Immutable<MessageEvent> => ({
  topic,
  schemaName: "foxglove.CompressedImage",
  // Received together: the differences are between the images' own timestamps
  receiveTime: { sec: 100, nsec: 0 },
  sizeInBytes: 0,
  message: { format: "jpeg", data: new Uint8Array(), timestamp: { sec, nsec } },
});

it("shows how far each camera's image is from the reference camera's", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public observe() {}
      public unobserve() {}
      public disconnect() {}
    },
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const topics = ["/front", "/left", "/right"];
  const renderer = new GridRenderer(() => {}, "", "reference");
  renderer.setTopics(topics, new Map());
  const elements = topics.map((topic) => {
    const element = {
      canvas: document.createElement("canvas"),
      timestamp: document.createElement("span"),
      timeDifference: document.createElement("span"),
      status: document.createElement("div"),
    };
    renderer.attach(topic, element, makeTile(topic));
    return element;
  });
  const shown = () => elements.map(({ timeDifference }) => timeDifference.textContent);
  const receive = async (...messages: Immutable<MessageEvent>[]) => {
    renderer.setFrame(messages);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  };

  // Nothing to compare to until the reference has an image
  renderer.setTimeReference("/front");
  await receive(image("/left", 9, 990_000_000));
  expect(shown()).toEqual(["", "", ""]);

  await receive(image("/front", 10, 0));
  expect(shown()).toEqual(["reference", "−10.0 ms", ""]);

  // A new image of the reference changes the others too
  await receive(image("/right", 10, 33_400_000), image("/front", 10, 10_000_000));
  expect(shown()).toEqual(["reference", "−20.0 ms", "+23.4 ms"]);

  renderer.setTimeReference("/left");
  expect(shown()).toEqual(["+20.0 ms", "reference", "+43.4 ms"]);

  renderer.setTimeReference(undefined);
  expect(shown()).toEqual(["", "", ""]);
  renderer.dispose();
});

it.each([
  [0n, "0 ms"],
  [20_000n, "+20 µs"],
  [-99_999n, "−100 µs"],
  [100_000n, "+0.1 ms"],
  [999_960_000n, "+1.00 s"],
  [-1_500_000_000n, "−1.50 s"],
])("formatTimeDifference formats %s ns", (ns, expected) => {
  expect(formatTimeDifference(ns)).toBe(expected);
});
