/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import type { TFunction } from "i18next";

import type { Renderer } from "./Renderer";
import { positionMenuItems } from "./positionMenuItems";
import type { MeasurementTool } from "./renderables/MeasurementTool";

function setup({
  draftState,
  framePicking = false,
}: {
  draftState?: ReturnType<MeasurementTool["getDraftState"]>;
  framePicking?: boolean;
} = {}) {
  const finishMeasurement = vi.fn();
  const renderer = {
    framePicking,
    gl: { domElement: document.createElement("canvas") },
    measurementTool: {
      getDraftState: () => draftState,
      finishMeasurement,
      pickPosition: async () => undefined,
      positionFrames: () => ({ fixed: "map" }),
    },
  } as unknown as Renderer;
  const t = ((key: string) => key) as unknown as TFunction<"panelContextMenu">;
  const items = positionMenuItems(renderer, { clientX: 1, clientY: 2, target: undefined }, t);
  return { finishMeasurement, items: items.filter((item) => item.type === "item") };
}

describe("positionMenuItems", () => {
  it("copies and starts measuring when no points are being placed", () => {
    const { items } = setup();
    expect(items.map((item) => item.label)).toEqual(["copyPosition", "measureFromHere"]);
  });

  it("finishes the measurement being placed instead of starting another", () => {
    const { items, finishMeasurement } = setup({ draftState: "finishable" });
    expect(items.map((item) => item.label)).toEqual(["finishMeasurement", "copyPosition"]);
    items[0]!.onclick();
    expect(finishMeasurement).toHaveBeenCalledOnce();
  });

  it("can't finish with too few points", () => {
    expect(setup({ draftState: "incomplete" }).items[0]!.disabled).toBe(true);
  });

  it("only copies while frames are picked", () => {
    const { items } = setup({ framePicking: true });
    expect(items.map((item) => item.label)).toEqual(["copyPosition"]);
  });
});
