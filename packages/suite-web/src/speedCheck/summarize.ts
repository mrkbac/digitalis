// SPDX-License-Identifier: MPL-2.0

export type FrameStats = {
  fps: number;
  /** Frames per second at the shortest usual time between frames: the display's rate, if reached. */
  hz: number;
  msMedian: number;
  msP95: number;
  msP99: number;
  msMax: number;
  over50ms: number;
};

/** What the JS Self-Profiling API returns. */
export type ProfilerTrace = {
  resources: readonly string[];
  frames: readonly { name: string; resourceId?: number; line?: number; column?: number }[];
  stacks: readonly { frameId: number; parentId?: number }[];
  samples: readonly { timestamp: number; stackId?: number }[];
};

export type ProfileSummary = {
  samples: number;
  /** Share of the time the main thread ran a script. */
  scriptShare: number;
  /** Percent of the time in the function itself. */
  self: [percent: number, where: string][];
  /** Percent of the time in the function and what it calls. */
  total: [percent: number, where: string][];
};

const round = (value: number, digits = 1) => Number(value.toFixed(digits));

/** `times`: when each animation frame started, in ms. */
export function summarizeFrames(times: readonly number[]): FrameStats {
  const intervals: number[] = [];
  for (let i = 1; i < times.length; i++) {
    intervals.push(times[i]! - times[i - 1]!);
  }
  const sorted = [...intervals].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
  const refreshMs = at(0.1);
  const totalMs = (times.at(-1) ?? 0) - (times[0] ?? 0);
  if (refreshMs <= 0 || totalMs <= 0) {
    throw new Error("No frames were drawn during the measurement");
  }
  return {
    fps: round((intervals.length * 1000) / totalMs),
    hz: Math.round(1000 / refreshMs),
    msMedian: round(at(0.5)),
    msP95: round(at(0.95)),
    msP99: round(at(0.99)),
    msMax: round(at(1)),
    over50ms: intervals.filter((ms) => ms > 50).length,
  };
}

export function summarizeProfile(trace: ProfilerTrace, limit = 15): ProfileSummary {
  const self = new Map<number, number>();
  const total = new Map<number, number>();
  const add = (counts: Map<number, number>, frameId: number) =>
    counts.set(frameId, (counts.get(frameId) ?? 0) + 1);
  let busy = 0;
  for (const sample of trace.samples) {
    if (sample.stackId == undefined) {
      continue;
    }
    busy++;
    const seen = new Set<number>();
    let stackId: number | undefined = sample.stackId;
    while (stackId != undefined) {
      const stack: ProfilerTrace["stacks"][number] = trace.stacks[stackId]!;
      if (seen.size === 0) {
        add(self, stack.frameId);
      }
      // Once per sample, also for a function that calls itself
      if (!seen.has(stack.frameId)) {
        seen.add(stack.frameId);
        add(total, stack.frameId);
      }
      stackId = stack.parentId;
    }
  }
  const count = Math.max(1, trace.samples.length);
  const top = (counts: Map<number, number>) =>
    [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([frameId, samples]): [number, string] => {
        const { name, resourceId, line, column } = trace.frames[frameId]!;
        const url = resourceId != undefined ? trace.resources[resourceId]! : "";
        const place = url === "" ? "" : `@${url.slice(url.lastIndexOf("/") + 1)}:${line}:${column}`;
        return [round((samples / count) * 100), `${name}${place}`];
      });
  return {
    samples: trace.samples.length,
    scriptShare: round(busy / count, 3),
    self: top(self),
    total: top(total),
  };
}
