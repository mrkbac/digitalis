/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { addDrawStatsSource, type DrawStatsSource, watchDrawStats } from "./panelDrawStats";

function createSource(panelId: string): DrawStatsSource {
  const panel = document.createElement("div");
  panel.dataset.panelId = panelId;
  const element = panel.appendChild(document.createElement("canvas"));
  return { element, totals: undefined, redraw: vi.fn() };
}

describe("watchDrawStats", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports averages, keeps the last ones at rest, and measures only while watched", () => {
    const source = createSource("3D!a");
    const remove = addDrawStatsSource(source);
    expect(source.totals).toBeUndefined();

    const onStats = vi.fn();
    const stop = watchDrawStats(onStats, 1000);
    expect(source.redraw).toHaveBeenCalledTimes(1);
    expect(onStats).toHaveBeenLastCalledWith([{ panelId: "3D!a", drawsPerSecond: 0 }]);

    Object.assign(source.totals!, { draws: 4, cpuMs: 10, drawCalls: 7, triangles: 12 });
    vi.advanceTimersByTime(1000);
    const stats = { panelId: "3D!a", cpuMs: 2.5, drawCalls: 7, triangles: 12 };
    expect(onStats).toHaveBeenLastCalledWith([{ ...stats, drawsPerSecond: 4, gpuMs: undefined }]);

    source.totals!.gpuMs = 1.5;
    vi.advanceTimersByTime(1000);
    expect(onStats).toHaveBeenLastCalledWith([{ ...stats, drawsPerSecond: 0, gpuMs: 1.5 }]);

    const late = createSource("Image!b");
    const removeLate = addDrawStatsSource(late);
    expect(late.totals).toBeDefined();
    removeLate();

    stop();
    expect(source.totals).toBeUndefined();
    remove();
  });
});
