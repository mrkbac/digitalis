/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import type { OffscreenCanvasRenderer } from "@digitalis/suite-base/panels/Plot/OffscreenCanvasRenderer";
import type {
  ChartScales,
  UpdateAction,
  UpdatedBounds,
} from "@digitalis/suite-base/panels/Plot/types";

import { ChartUpdater } from "./ChartUpdater";

const createScales = (max: number): ChartScales => ({
  x: { min: 0, max, left: 0, right: 100 },
  y: { min: 0, max: 1, top: 0, bottom: 100 },
});

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function setup() {
  let scales = createScales(10);
  const renderer = {
    update: vi.fn(async (_action: UpdateAction): Promise<UpdatedBounds | undefined> => undefined),
    updateDatasets: vi.fn(async () => scales),
    getScales: vi.fn(async () => scales),
  };
  const onFinish = vi.fn();
  const callbacks = {
    onStart: vi.fn(() => onFinish),
    onScales: vi.fn(),
    onError: vi.fn(),
  };
  return {
    renderer,
    callbacks,
    onFinish,
    updater: new ChartUpdater(renderer as unknown as OffscreenCanvasRenderer, callbacks),
    setScales: (max: number) => {
      scales = createScales(max);
    },
  };
}

describe("ChartUpdater", () => {
  it("sends the changes of one task together and draws them once", async () => {
    const { renderer, callbacks, onFinish, updater } = setup();
    updater.update({ xBounds: { min: 0, max: 5 } });
    updater.update({ xAxisLabel: "Time" });
    updater.updateDatasets([{ data: [] }]);
    await flush();

    expect(renderer.update).toHaveBeenCalledTimes(1);
    expect(renderer.update).toHaveBeenCalledWith({
      type: "update",
      xBounds: { min: 0, max: 5 },
      xAxisLabel: "Time",
      datasetsFollow: true,
    });
    expect(renderer.updateDatasets).toHaveBeenCalledTimes(1);
    expect(callbacks.onStart).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("lets the app wait until its content is drawn, and combines what comes while it draws", async () => {
    const { renderer, callbacks, onFinish, updater } = setup();
    const { promise, resolve: finishDrawing } = Promise.withResolvers<ChartScales>();
    renderer.updateDatasets.mockReturnValueOnce(promise);
    updater.updateDatasets([{ data: [] }]);
    await flush();
    expect(onFinish).not.toHaveBeenCalled();

    updater.updateDatasets([{ data: [] }]);
    updater.updateDatasets([{ data: [], label: "newest" }]);
    await flush();
    expect(callbacks.onStart).toHaveBeenCalledTimes(2);
    expect(onFinish).not.toHaveBeenCalled();

    finishDrawing(createScales(10));
    await flush();
    expect(renderer.updateDatasets.mock.calls).toEqual([
      [[{ data: [] }]],
      [[{ data: [], label: "newest" }]],
    ]);
    expect(onFinish).toHaveBeenCalledTimes(2);
  });

  it("finishes when it is destroyed while the worker draws", async () => {
    const { renderer, callbacks, onFinish, updater } = setup();
    renderer.update.mockReturnValueOnce(new Promise(() => {}));
    updater.update({ xAxisLabel: "Time" });
    await flush();
    updater.destroy();
    expect(onFinish).toHaveBeenCalledTimes(1);

    updater.update({ xAxisLabel: "" });
    await flush();
    expect(callbacks.onStart).toHaveBeenCalledTimes(1);
    expect(renderer.update).toHaveBeenCalledTimes(1);
  });

  it("drops waiting gestures, but not waiting content", async () => {
    const { renderer, updater } = setup();
    updater.addInteractionEvent({ type: "scroll", deltaX: 5, deltaY: 0 });
    updater.dropGestures();
    await flush();
    expect(renderer.update).not.toHaveBeenCalled();

    updater.addInteractionEvent({ type: "scroll", deltaX: 5, deltaY: 0 });
    updater.update({ xAxisLabel: "Time" });
    updater.dropGestures();
    await flush();
    expect(renderer.update.mock.calls).toEqual([
      [{ type: "update", xAxisLabel: "Time", datasetsFollow: false }],
    ]);
  });

  it("combines gestures made while the chart draws and keeps every step", async () => {
    const { renderer, callbacks, updater } = setup();
    const { promise: isDrawn, resolve: finishDrawing } = Promise.withResolvers<undefined>();
    renderer.update.mockReturnValueOnce(isDrawn);
    updater.addInteractionEvent({ type: "panstart", deltaX: 10, deltaY: 0 });
    await flush();
    updater.addInteractionEvent({ type: "panmove", deltaX: 20, deltaY: 0 });
    updater.addInteractionEvent({ type: "panmove", deltaX: 30, deltaY: 0 });
    updater.addInteractionEvent({ type: "panend" });
    await flush();
    expect(renderer.update).toHaveBeenCalledTimes(1);

    finishDrawing(undefined);
    await flush();

    expect(renderer.update).toHaveBeenCalledTimes(2);
    expect(renderer.update.mock.calls[1]![0].interactionEvents).toEqual([
      { type: "panmove", deltaX: 20, deltaY: 0 },
      { type: "panmove", deltaX: 30, deltaY: 0 },
      { type: "panend" },
    ]);
    // Playback needn't wait for a gesture
    expect(callbacks.onStart).not.toHaveBeenCalled();
  });

  it("reports scales when they change, and whether a gesture changed them", async () => {
    const { renderer, callbacks, updater, setScales } = setup();
    updater.update({ xBounds: { min: 0, max: 10 } });
    await flush();
    updater.update({ xAxisLabel: "Time" });
    await flush();
    expect(callbacks.onScales.mock.calls).toEqual([[createScales(10), { userInteraction: false }]]);

    // The end of the data moves on, while a swipe up doesn't move the view
    setScales(11);
    updater.update({ xBounds: { min: 0, max: 11 } });
    updater.addInteractionEvent({ type: "scroll", deltaX: 0, deltaY: 5 });
    await flush();
    expect(callbacks.onScales).toHaveBeenLastCalledWith(createScales(11), {
      userInteraction: false,
    });

    setScales(5);
    renderer.update.mockResolvedValueOnce({
      x: { min: 0, max: 5 },
      y: { min: 0, max: 1 },
      isMoved: true,
    });
    updater.addInteractionEvent({ type: "scroll", deltaX: 5, deltaY: 0 });
    await flush();
    expect(callbacks.onScales).toHaveBeenLastCalledWith(createScales(5), { userInteraction: true });
  });

  it("zooms and moves with two fingers, once per frame", async () => {
    const { renderer, updater } = setup();
    const pinch = { center: { x: 50, y: 20 }, deltaX: 4, deltaY: 6, scale: 2, rotation: 0 };
    updater.pinch(pinch, { left: 0, top: 0 });
    updater.pinch(pinch, { left: 0, top: 0 });
    await vi.waitFor(() => {
      expect(renderer.update).toHaveBeenCalled();
    });

    expect(renderer.update).toHaveBeenCalledTimes(1);
    const events = renderer.update.mock.calls[0]![0].interactionEvents;
    expect(events).toHaveLength(4);
    expect(events).toMatchObject([
      { type: "scroll", deltaX: -4, deltaY: 0 },
      { type: "wheel", span: 0.5, clientX: 50 },
      { type: "scroll" },
      { type: "wheel" },
    ]);
  });

  it("resumes playback and reports the error when drawing fails", async () => {
    const { renderer, callbacks, onFinish, updater } = setup();
    const error = new Error("no context");
    renderer.update.mockRejectedValueOnce(error);
    updater.update({ size: { width: 1, height: 1 } });
    await flush();

    expect(callbacks.onError).toHaveBeenCalledWith(error);
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("sends nothing once destroyed", async () => {
    const { renderer, onFinish, updater } = setup();
    updater.update({ xAxisLabel: "Time" });
    updater.destroy();
    await flush();

    expect(renderer.update).not.toHaveBeenCalled();
    expect(onFinish).toHaveBeenCalledTimes(1);
  });
});
