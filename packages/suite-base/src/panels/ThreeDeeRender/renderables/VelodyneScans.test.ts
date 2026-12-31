// SPDX-License-Identifier: MPL-2.0

import type { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";

import type { PointCloudHistoryRenderable } from "./PointClouds";
import { VelodyneScans } from "./VelodyneScans";

it("filters again when a variable in the filter or the filter mode changes", () => {
  const listeners = new Map<string, () => void>();
  const renderer = {
    settings: { setNodesForKey: vi.fn() },
    topics: [],
    config: { topics: {} },
    on: (name: string, listener: () => void) => listeners.set(name, listener),
    off: (name: string, listener: () => void) => {
      expect(listeners.get(name)).toBe(listener);
      listeners.delete(name);
    },
    queueAnimationFrame: vi.fn(),
  };
  const extension = new VelodyneScans(renderer as unknown as Renderer);
  const add = (topic: string, pointFilter: string) => {
    const applySettings = vi.fn();
    const renderable = { userData: { settings: { pointFilter } }, applySettings, dispose: vi.fn() };
    extension.renderables.set(topic, renderable as unknown as PointCloudHistoryRenderable);
    return applySettings;
  };
  const withVariable = add("/a", "{intensity>$least}");
  const without = add("/b", "{intensity>1}");
  const unfiltered = add("/c", "");
  listeners.get("variablesChange")!();
  expect(withVariable).toHaveBeenCalledTimes(1);
  expect(without).not.toHaveBeenCalled();
  expect(renderer.queueAnimationFrame).toHaveBeenCalledTimes(1);

  listeners.get("filterModeChange")!();
  expect(withVariable).toHaveBeenCalledTimes(2);
  expect(without).toHaveBeenCalledTimes(1);
  expect(unfiltered).not.toHaveBeenCalled();
  expect(renderer.queueAnimationFrame).toHaveBeenCalledTimes(2);

  extension.dispose();
  expect(listeners.size).toBe(0);
});
