// SPDX-License-Identifier: MPL-2.0

import type { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";

import type { PointCloudHistoryRenderable } from "./PointClouds";
import { VelodyneScans } from "./VelodyneScans";

it("filters again when a variable in the filter changes", () => {
  const listeners = new Set<() => void>();
  const renderer = {
    settings: { setNodesForKey: vi.fn() },
    topics: [],
    config: { topics: {} },
    on: (_name: string, listener: () => void) => listeners.add(listener),
    off: (_name: string, listener: () => void) => listeners.delete(listener),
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
  for (const listener of listeners) {
    listener();
  }
  expect(withVariable).toHaveBeenCalledTimes(1);
  expect(without).not.toHaveBeenCalled();
  expect(renderer.queueAnimationFrame).toHaveBeenCalled();

  extension.dispose();
  expect(listeners.size).toBe(0);
});
