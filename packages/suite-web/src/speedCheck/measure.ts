// SPDX-License-Identifier: MPL-2.0

import {
  FrameStats,
  ProfileSummary,
  ProfilerTrace,
  summarizeFrames,
  summarizeProfile,
} from "./summarize";

type LongFrame = PerformanceEntry & {
  blockingDuration: number;
  renderStart: number;
  styleAndLayoutStart: number;
  scripts: readonly {
    duration: number;
    forcedStyleAndLayoutDuration: number;
    invoker: string;
    sourceURL: string;
    sourceFunctionName: string;
    sourceCharPosition: number;
  }[];
};

type SelfProfiler = { stop: () => Promise<ProfilerTrace> };
type SelfProfilerConstructor = new (options: {
  sampleInterval: number;
  maxBufferSize: number;
}) => SelfProfiler;

type Counters = {
  submits: number;
  bufferBytes: number;
  textureBytes: number;
  imageCopies: number;
  pipelines: number;
  textures: number;
  /** Per drawn frame, from its first submit until the graphics card finished it. */
  gpuFrameMs: number[];
  /** Time with at least one frame on the graphics card. */
  gpuBusyMs: number;
  videoDecodeMs: number[];
  videoDrops: number;
  /** Answer times of calls to workers (Comlink), by method. */
  workerCallMs: Map<string, number[]>;
};

export type StepResult = {
  frames: FrameStats;
  gpu: {
    drawnPerSec: number;
    msMedian: number;
    msP95: number;
    busyShare: number;
    submitsPerFrame: number;
    bufferMBPerSec: number;
    textureMBPerSec: number;
    imageCopiesPerSec: number;
    pipelines: number;
    textures: number;
  };
  video?: { framesPerSec: number; msMedian: number; msP95: number; errors: number };
  /** The methods of workers that were waited for longest. */
  workerCalls: { method: string; perSec: number; msMedian: number; msP95: number }[];
  longFrames: {
    count: number;
    blockingMs: number;
    layoutMs: number;
    forcedLayoutMs: number;
    top: { ms: number; where: string }[];
  };
  profile?: ProfileSummary;
};

const newCounters = (): Counters => ({
  submits: 0,
  bufferBytes: 0,
  textureBytes: 0,
  imageCopies: 0,
  pipelines: 0,
  textures: 0,
  gpuFrameMs: [],
  gpuBusyMs: 0,
  videoDecodeMs: [],
  videoDrops: 0,
  workerCallMs: new Map(),
});

let counters = newCounters();
let gpuBusyUntil = 0;

const round = (value: number, digits = 1) => Number(value.toFixed(digits));

function quantile(values: readonly number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
}

/** Runs `before` ahead of every call of a method, with the same arguments. */
function watchCalls<T extends object, K extends keyof T>(
  target: T,
  name: K,
  before: (self: T, args: readonly unknown[]) => void,
): void {
  const original = target[name] as unknown as (...args: unknown[]) => unknown;
  target[name] = function (this: T, ...args: unknown[]) {
    before(this, args);
    return original.apply(this, args);
  } as unknown as T[K];
}

/** Times each Comlink call, which posts `{ id, path }` and gets a message with that id back. */
function watchWorkerCalls<T extends EventTarget & { postMessage: unknown }>(prototype: T): void {
  const pending = new WeakMap<T, Map<string, { method: string; sentAt: number }>>();
  watchCalls(prototype, "postMessage", (target, [message]) => {
    const { id, path } = (message ?? {}) as { id?: unknown; path?: unknown };
    if (typeof id !== "string" || !Array.isArray(path)) {
      return;
    }
    let calls = pending.get(target);
    if (!calls) {
      const created = new Map<string, { method: string; sentAt: number }>();
      calls = created;
      pending.set(target, created);
      target.addEventListener("message", (event) => {
        const answer = (event as MessageEvent<{ id?: string } | undefined>).data;
        const call = answer?.id != undefined ? created.get(answer.id) : undefined;
        if (!call) {
          return;
        }
        created.delete(answer!.id!);
        const times = counters.workerCallMs.get(call.method) ?? [];
        times.push(performance.now() - call.sentAt);
        counters.workerCallMs.set(call.method, times);
      });
    }
    calls.set(id, { method: path.join("."), sentAt: performance.now() });
  });
}

/** Counts what goes to the graphics card and the video decoder. Call before the app starts. */
export function installCounters(): void {
  if (typeof GPUQueue !== "undefined") {
    let isFrameWatched = false;
    watchCalls(GPUQueue.prototype, "submit", (queue) => {
      counters.submits++;
      if (isFrameWatched) {
        return;
      }
      isFrameWatched = true;
      const startedAt = performance.now();
      const current = counters;
      // After the frame's last submit: the handler that draws it runs to its end first
      queueMicrotask(() => {
        isFrameWatched = false;
        void queue.onSubmittedWorkDone().then(() => {
          const now = performance.now();
          current.gpuFrameMs.push(now - startedAt);
          current.gpuBusyMs += Math.max(0, now - Math.max(startedAt, gpuBusyUntil));
          gpuBusyUntil = now;
        });
      });
    });
    watchCalls(GPUQueue.prototype, "writeBuffer", (_queue, [, , data, offset, size]) => {
      const elementBytes = ArrayBuffer.isView(data)
        ? (((data as Uint8Array).BYTES_PER_ELEMENT as number | undefined) ?? 1)
        : 1;
      counters.bufferBytes +=
        size != undefined
          ? (size as number) * elementBytes
          : (data as ArrayBuffer).byteLength - ((offset as number | undefined) ?? 0) * elementBytes;
    });
    watchCalls(GPUQueue.prototype, "writeTexture", (_queue, [, data]) => {
      counters.textureBytes += (data as ArrayBuffer).byteLength;
    });
    watchCalls(GPUQueue.prototype, "copyExternalImageToTexture", () => {
      counters.imageCopies++;
    });
    const countPipeline = () => {
      counters.pipelines++;
    };
    for (const name of [
      "createRenderPipeline",
      "createRenderPipelineAsync",
      "createComputePipeline",
      "createComputePipelineAsync",
    ] as const) {
      watchCalls(GPUDevice.prototype, name, countPipeline);
    }
    watchCalls(GPUDevice.prototype, "createTexture", () => {
      counters.textures++;
    });
  }

  if (typeof VideoDecoder !== "undefined") {
    const sentAt = new Map<number, number>();
    const Original = window.VideoDecoder;
    window.VideoDecoder = class extends Original {
      public constructor(init: VideoDecoderInit) {
        super({
          output: (frame) => {
            const started = sentAt.get(frame.timestamp);
            sentAt.delete(frame.timestamp);
            if (started != undefined) {
              counters.videoDecodeMs.push(performance.now() - started);
            }
            init.output(frame);
          },
          error: (error) => {
            counters.videoDrops++;
            init.error(error);
          },
        });
      }
      public override decode(chunk: EncodedVideoChunk): void {
        sentAt.set(chunk.timestamp, performance.now());
        super.decode(chunk);
      }
    };
  }

  watchWorkerCalls(Worker.prototype);
  watchWorkerCalls(MessagePort.prototype);

  // The steps send their own pointer events, and the browser knows no such pointer to capture
  // oxlint-disable-next-line typescript/unbound-method -- called with its element below
  const setPointerCapture = Element.prototype.setPointerCapture;
  Element.prototype.setPointerCapture = function (pointerId) {
    if (pointerId !== SCRIPTED_POINTER_ID) {
      setPointerCapture.call(this, pointerId);
    }
  };
}

export const SCRIPTED_POINTER_ID = 9001;

function chunkName(url: string): string {
  return url.slice(url.lastIndexOf("/") + 1);
}

/** Measures the page for `ms`, calling `onFrame` with the time since the start in every frame. */
export async function measure(
  ms: number,
  onFrame?: (elapsedMs: number) => void,
): Promise<StepResult> {
  const longFrames: LongFrame[] = [];
  let observer: PerformanceObserver | undefined;
  if (PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")) {
    observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        longFrames.push(entry as LongFrame);
      }
    });
    observer.observe({ type: "long-animation-frame" });
  }

  const Profiler = (window as { Profiler?: SelfProfilerConstructor }).Profiler;
  let profiler: SelfProfiler | undefined;
  try {
    profiler = Profiler && new Profiler({ sampleInterval: 10, maxBufferSize: 20_000 });
  } catch {
    // Without the page header that allows it: the other numbers don't need it
  }

  const counted = (counters = newCounters());
  const times: number[] = [];
  const startedAt = performance.now();
  await new Promise<void>((resolve) => {
    const tick = (time: number) => {
      times.push(time);
      const elapsed = performance.now() - startedAt;
      if (elapsed >= ms) {
        resolve();
        return;
      }
      onFrame?.(elapsed);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const seconds = (performance.now() - startedAt) / 1000;
  counters = newCounters();
  const trace = await profiler?.stop();
  observer?.disconnect();

  const inTime = longFrames.filter((frame) => frame.startTime >= startedAt);
  const scripts = new Map<string, number>();
  let forcedLayoutMs = 0;
  for (const frame of inTime) {
    for (const script of frame.scripts) {
      const where = `${script.invoker.replace(/https?:\S*\//, "")} ${script.sourceFunctionName}@${chunkName(script.sourceURL)}:${script.sourceCharPosition}`;
      scripts.set(where, (scripts.get(where) ?? 0) + script.duration);
      forcedLayoutMs += script.forcedStyleAndLayoutDuration;
    }
  }

  const drawn = counted.gpuFrameMs.length;
  return {
    frames: summarizeFrames(times),
    gpu: {
      drawnPerSec: round(drawn / seconds),
      msMedian: round(quantile(counted.gpuFrameMs, 0.5)),
      msP95: round(quantile(counted.gpuFrameMs, 0.95)),
      busyShare: round(counted.gpuBusyMs / 1000 / seconds, 2),
      submitsPerFrame: round(drawn > 0 ? counted.submits / drawn : 0),
      bufferMBPerSec: round(counted.bufferBytes / 1e6 / seconds),
      textureMBPerSec: round(counted.textureBytes / 1e6 / seconds),
      imageCopiesPerSec: round(counted.imageCopies / seconds),
      pipelines: counted.pipelines,
      textures: counted.textures,
    },
    ...(counted.videoDecodeMs.length > 0 || counted.videoDrops > 0
      ? {
          video: {
            framesPerSec: round(counted.videoDecodeMs.length / seconds),
            msMedian: round(quantile(counted.videoDecodeMs, 0.5)),
            msP95: round(quantile(counted.videoDecodeMs, 0.95)),
            errors: counted.videoDrops,
          },
        }
      : {}),
    workerCalls: [...counted.workerCallMs]
      .map(([method, answerMs]) => ({
        method,
        totalMs: answerMs.reduce((sum, time) => sum + time, 0),
        perSec: round(answerMs.length / seconds),
        msMedian: round(quantile(answerMs, 0.5)),
        msP95: round(quantile(answerMs, 0.95)),
      }))
      .sort((a, b) => b.totalMs - a.totalMs)
      .slice(0, 6)
      .map(({ totalMs: _totalMs, ...call }) => call),
    longFrames: {
      count: inTime.length,
      blockingMs: Math.round(inTime.reduce((sum, frame) => sum + frame.blockingDuration, 0)),
      layoutMs: Math.round(
        inTime.reduce(
          (sum, frame) =>
            sum +
            (frame.styleAndLayoutStart > 0
              ? frame.startTime + frame.duration - frame.styleAndLayoutStart
              : 0),
          0,
        ),
      ),
      forcedLayoutMs: Math.round(forcedLayoutMs),
      top: [...scripts]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([where, scriptMs]) => ({ ms: Math.round(scriptMs), where })),
    },
    ...(trace ? { profile: summarizeProfile(trace) } : {}),
  };
}
