/** @vitest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { setupVitestCanvasMock } from "vitest-canvas-mock";

import { PickableLabelPool } from "./PickableLabelPool";

vi.mock("three/webgpu", async () => {
  const { mockThreeWebGPU } = await import("./testing/fakeWebGPURenderer");
  return await mockThreeWebGPU();
});

it("gives the same layout each time, also for a text with a space", () => {
  setupVitestCanvasMock();
  const pool = new PickableLabelPool({ fontFamily: "monospace" });
  const { width } = pool.fontManager.layout("a b");
  pool.fontManager.layout("a b");
  expect(pool.fontManager.layout("a b").width).toBe(width);
  expect(pool.fontManager.layout("abc").width).toBe(width);
  pool.dispose();
});

it("spaces narrow and wide letters evenly, but keeps the room of letters of twice the width", () => {
  setupVitestCanvasMock();
  const pool = new PickableLabelPool({ fontFamily: "monospace" });
  const { fontManager } = pool;
  fontManager.update("im\u4e2d");
  const { charInfo } = fontManager.atlasData;
  Object.assign(charInfo["i"]!, { xAdvance: 1 });
  Object.assign(charInfo["m"]!, { xAdvance: 2 });
  Object.assign(charInfo["\u4e2d"]!, { xAdvance: 70 });
  fontManager.layout("im\u4e2d");
  expect(charInfo["i"]!.xAdvance).toBe(charInfo["m"]!.xAdvance);
  expect(charInfo["\u4e2d"]!.xAdvance).toBe(70);
  pool.dispose();
});
