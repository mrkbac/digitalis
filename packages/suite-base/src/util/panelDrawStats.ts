// SPDX-License-Identifier: MPL-2.0

/** What a panel drew since the last reading. Times are in milliseconds. */
export type DrawTotals = {
  draws: number;
  /** Time on the main thread, including what the panel did to get ready for the draws */
  cpuMs: number;
  /** Of the last measured draw; undefined when the browser doesn't tell */
  gpuMs: number | undefined;
  /** Of the last draw */
  drawCalls: number;
  triangles: number;
};

/** A panel that can measure its own drawing. It only does while `totals` is set. */
export type DrawStatsSource = {
  /** Inside the panel, which tells whose numbers these are */
  readonly element: Element;
  totals: DrawTotals | undefined;
  /** Draws soon, so that a panel at rest has numbers too */
  redraw: () => void;
};

const sources = new Set<DrawStatsSource>();
let watchers = 0;

const noTotals = (): DrawTotals => ({
  draws: 0,
  cpuMs: 0,
  gpuMs: undefined,
  drawCalls: 0,
  triangles: 0,
});

function startMeasuring(source: DrawStatsSource): void {
  source.totals = noTotals();
  source.redraw();
}

/** Returns a function that removes it again */
export function addDrawStatsSource(source: DrawStatsSource): () => void {
  sources.add(source);
  if (watchers > 0) {
    startMeasuring(source);
  }
  return () => {
    sources.delete(source);
  };
}

export type PanelDrawStats = {
  panelId: string;
  drawsPerSecond: number;
  /** Per draw, on average. A panel that rests keeps the numbers of its last draws. */
  cpuMs: number;
  gpuMs: number | undefined;
  drawCalls: number;
  triangles: number;
};

/**
 * Lets the panels measure their drawing until the returned function is called, and reports the
 * numbers of the panels that drew every `intervalMs`.
 */
export function watchDrawStats(
  onStats: (stats: PanelDrawStats[]) => void,
  intervalMs: number,
): () => void {
  if (watchers++ === 0) {
    sources.forEach(startMeasuring);
  }
  const lastStats = new WeakMap<DrawStatsSource, PanelDrawStats>();
  let lastRead = performance.now();
  const interval = setInterval(() => {
    const now = performance.now();
    const seconds = (now - lastRead) / 1000;
    lastRead = now;
    const all: PanelDrawStats[] = [];
    for (const source of sources) {
      const { totals } = source;
      const panelId = source.element.closest<HTMLElement>("[data-panel-id]")?.dataset.panelId;
      if (!totals || panelId == undefined) {
        continue;
      }
      const last = lastStats.get(source);
      if (totals.draws > 0) {
        const { draws, cpuMs, gpuMs, drawCalls, triangles } = totals;
        lastStats.set(source, {
          panelId,
          drawsPerSecond: draws / seconds,
          cpuMs: cpuMs / draws,
          gpuMs,
          drawCalls,
          triangles,
        });
        totals.draws = totals.cpuMs = 0;
      } else if (last) {
        // The GPU time of the last draw arrives after it
        lastStats.set(source, { ...last, drawsPerSecond: 0, gpuMs: totals.gpuMs });
      }
      const stats = lastStats.get(source);
      if (stats) {
        all.push(stats);
      }
    }
    onStats(all);
  }, intervalMs);
  return () => {
    clearInterval(interval);
    if (--watchers === 0) {
      for (const source of sources) {
        source.totals = undefined;
      }
    }
  };
}
