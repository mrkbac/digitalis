/** @vitest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { setupVitestCanvasMock } from "vitest-canvas-mock";

import { PickableLabelPool } from "./PickableLabelPool";

vi.mock("three/webgpu", async () => {
  const { mockThreeWebGPU } = await import("./testing/fakeWebGPURenderer");
  return await mockThreeWebGPU();
});

it("spaces narrow and wide letters evenly, but keeps the room of letters of twice the width", () => {
  setupVitestCanvasMock();
  const pool = new PickableLabelPool({ fontFamily: "monospace" });
  const { fontManager } = pool;
  fontManager.update("im\u4e2d");
  const { charInfo } = fontManager.atlasData;
  Object.assign(charInfo[" "]!, { width: 24, xAdvance: 28 });
  Object.assign(charInfo["i"]!, { xAdvance: 34 });
  Object.assign(charInfo["m"]!, { xAdvance: 44 });
  Object.assign(charInfo["\u4e2d"]!, { xAdvance: 70 });
  fontManager.layout("im\u4e2d");
  expect(charInfo["i"]!.xAdvance).toBe(charInfo["m"]!.xAdvance);
  expect(charInfo["\u4e2d"]!.xAdvance).toBe(70);
  pool.dispose();
});
