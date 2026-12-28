// SPDX-License-Identifier: MPL-2.0

import type { Mock } from "vitest";

import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { MessageEvent, PlayerPresence } from "@digitalis/suite-base/players/types";

import { AnalysisItem } from "./sandbox";
import { compact, createAgentTools } from "./tools";

const sandbox = vi.hoisted(() => ({ result: "{}" }));

// The sandbox needs a real browser: here it reads the items and gives a fixed result.
vi.mock("./sandbox", () => ({
  transpileAnalysis: async (code: string) => code,
  runInSandbox: async (_code: string, items: AsyncIterable<AnalysisItem[]>) => {
    const iterator = items[Symbol.asyncIterator]();
    while ((await iterator.next()).done !== true) {
      // Only read
    }
    return sandbox.result;
  },
}));

const START = { sec: 100, nsec: 0 };

function event(seconds: number, speed: number): MessageEvent {
  return {
    topic: "/odom",
    schemaName: "Odom",
    receiveTime: { sec: START.sec + seconds, nsec: 0 },
    message: { speed, cloud: new Uint8Array(1000), points: [{ x: speed }] },
    sizeInBytes: 0,
  };
}

/** Ten seconds of /odom at 1 Hz; speed peaks at t=7. `drop` leaves out messages at those seconds. */
function pipeline(drop: number[] = []): () => MessagePipelineContext {
  const events = Array.from({ length: 10 }, (_, i) => event(i, i === 7 ? 9 : i % 3)).filter(
    (_, i) => !drop.includes(i),
  );
  const ctx = {
    seekPlayback: () => {},
    playerState: {
      capabilities: [PLAYER_CAPABILITIES.playbackControl],
      name: "example.mcap",
      urlState: { sourceId: "mcap-local-file" },
      activeData: {
        startTime: START,
        endTime: { sec: START.sec + 10, nsec: 0 },
        currentTime: START,
        isPlaying: false,
        topicStats: new Map([["/odom", { numMessages: 10 }]]),
        recordingFiles: [
          {
            name: "example.mcap",
            sizeBytes: 2_000_000,
            library: "mcap example",
            footerIndexed: true,
            channels: [{ id: 1, topic: "/odom", messageEncoding: "cdr", metadata: {} }],
            schemaCount: 1,
            compression: [
              { format: "zstd", compressedBytes: 1_000_000, uncompressedBytes: 4_000_000 },
            ],
            attachments: [
              { name: "notes.txt", mediaType: "text/plain", sizeBytes: 100, offset: 0 },
            ],
          },
        ],
      },
    },
    getMetadata: () => [{ name: "run", metadata: { robot: "example" } }],
    sortedTopics: [{ name: "/odom", schemaName: "Odom" }, { name: "/raw" }],
    datatypes: new Map([["Odom", { definitions: [{ name: "speed", type: "float64" }] }]]),
    getBatchIterator: (topic: string) =>
      (async function* () {
        for (const msgEvent of events.filter((e) => e.topic === topic)) {
          yield { type: "message-event" as const, msgEvent };
        }
      })(),
  };
  return () => ctx as unknown as MessagePipelineContext;
}

function tool(name: string, drop?: number[]) {
  const found = createAgentTools(pipeline(drop)).find((candidate) => candidate.name === name);
  if (!found) {
    throw new Error(name);
  }
  return found;
}

describe("compact", () => {
  it("cuts long arrays and hides byte blobs", () => {
    expect(compact({ a: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], b: new Uint8Array(5) })).toEqual({
      a: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, "…(2 more, 12 total)"],
      b: "<Uint8Array length 5>",
    });
  });
});

describe("get_messages", () => {
  it("reports stats over every message and spreads samples over the range", async () => {
    const result = await tool("get_messages").run(
      { path: "/odom.speed", limit: 2 },
      new AbortController().signal,
    );
    expect(result).toContain("10 messages read");
    expect(result).toContain("max 9 at 7 s");
    expect(result).toContain("t=0 s: 0");
    expect(result).toContain("t=5 s: 2");
  });

  it("names the path that reads every item when a field path steps over an array", async () => {
    await expect(
      tool("get_messages").run({ path: "/odom.points.x" }, new AbortController().signal),
    ).rejects.toThrow("/odom.points is an array, so pick its items: /odom.points[:].x");
    expect(
      await tool("get_messages").run({ path: "/odom.points[:].x" }, new AbortController().signal),
    ).toContain("max 9 at 7 s");
  });

  it("rejects an invalid path", async () => {
    await expect(
      tool("get_messages").run({ path: "/odom.[" }, new AbortController().signal),
    ).rejects.toThrow("Not a valid message path");
    // The parser logs what it couldn't parse.
    (console.error as Mock).mockClear();
  });
});

describe("get_overview", () => {
  it("lists topics with counts and rates", async () => {
    const result = await tool("get_overview").run({}, new AbortController().signal);
    expect(result).toContain("Source: recording example.mcap (local)");
    expect(result).toContain("Duration: 10 s");
    expect(result).toContain("Start: 1970-01-01T00:01:40.000Z");
    expect(result).toContain(
      "File example.mcap: 1.9 MiB; chunks zstd 976.6 KiB, 3.8 MiB uncompressed (4x); 1 channels, 1 schemas; written by mcap example",
    );
    expect(result).toContain("Attachments: notes.txt (text/plain, 100 Bytes)");
    expect(result).toContain("Metadata run: robot=example");
    expect(result).toContain("/odom | Odom | 10 | 1");
    expect(result).not.toContain("Still indexing");
  });

  it("says the duration is provisional while the file is still indexed", async () => {
    const ctx = pipeline()();
    const indexing: MessagePipelineContext = {
      ...ctx,
      playerState: {
        ...ctx.playerState,
        alerts: [{ severity: "info", message: "Indexing this file: 40% read", indexing: true }],
      },
    };
    const overview = createAgentTools(() => indexing).find((t) => t.name === "get_overview")!;
    expect(await overview.run({}, new AbortController().signal)).toContain(
      "Duration: 10 s\nStill indexing (Indexing this file: 40% read): the duration, end time and message counts are only those of the part indexed so far",
    );
  });
});

describe("get_overview without data", () => {
  it.each([
    [PlayerPresence.INITIALIZING, "try again in a few seconds"],
    [PlayerPresence.NOT_PRESENT, "No data source is open"],
    [PlayerPresence.ERROR, "No data source is open"],
  ])("says what to do when the source is %s", async (presence, message) => {
    const ctx = pipeline()();
    const context = {
      ...ctx,
      playerState: { ...ctx.playerState, presence, activeData: undefined },
    };
    const overview = createAgentTools(() => context).find((t) => t.name === "get_overview")!;
    await expect(overview.run({}, new AbortController().signal)).rejects.toThrow(message);
  });
});

describe("get_overview on a live source", () => {
  it("says it is live, with the session and the kept history", async () => {
    const ctx = pipeline()();
    const live: MessagePipelineContext = {
      ...ctx,
      playerState: {
        ...ctx.playerState,
        // A live connection with rolling history can seek, but it is still live.
        capabilities: [PLAYER_CAPABILITIES.playbackControl, PLAYER_CAPABILITIES.liveHistory],
        name: "ws://localhost:8765",
        activeData: {
          ...ctx.playerState.activeData!,
          recordingFiles: undefined,
          totalBytesReceived: 6_000_000,
          liveStats: {
            connectedAtMs: Date.now() - 60_000,
            historyMessages: 50,
            historyBytes: 1024,
            historyLimitBytes: 2048,
          },
        },
      },
    };
    const overview = createAgentTools(() => live).find((t) => t.name === "get_overview")!;
    const result = await overview.run({}, new AbortController().signal);
    expect(result).toMatch(
      /Source: live ws:\/\/localhost:8765, connected 1(\.\d+)? min, 5.7 MiB received/,
    );
    expect(result).toContain("History kept: 50 messages, 1.0 KiB of 2.0 KiB");
    expect(result).toContain("Counts below are so far");
  });
});

describe("get_message_at", () => {
  function setup({ live, history = true }: { live: boolean; history?: boolean }) {
    const ctx = pipeline()();
    const events = Array.from({ length: 60 }, (_, i) => event(i, i));
    const getBatchIterator = vi.fn(
      (_topic: string, options?: { start?: { sec: number }; end?: { sec: number } }) =>
        (async function* () {
          for (const msgEvent of events) {
            const { sec } = msgEvent.receiveTime;
            if (sec >= options!.start!.sec && sec <= options!.end!.sec) {
              yield { type: "message-event" as const, msgEvent };
            }
          }
        })(),
    );
    const context = {
      ...ctx,
      playerState: {
        ...ctx.playerState,
        capabilities: live ? [PLAYER_CAPABILITIES.liveHistory] : ctx.playerState.capabilities,
      },
      // Live players have no indexed lookup.
      getMessageAtTime: async () => (live ? undefined : events[3]),
      getBatchIterator: history ? getBatchIterator : () => undefined,
    } as unknown as MessagePipelineContext;
    const found = createAgentTools(() => context).find((t) => t.name === "get_message_at")!;
    const run = async (path: string, time: number) =>
      await found.run({ path, time_s: time }, new AbortController().signal);
    return { context, events, getBatchIterator, run, tool: found };
  }

  it("uses the indexed lookup of a recording", async () => {
    const { getBatchIterator, run } = setup({ live: false });
    expect(await run("/odom.speed", 3)).toBe("t=3 s: 3");
    expect(getBatchIterator).not.toHaveBeenCalled();
  });

  it("finds the latest message in a live source's history", async () => {
    const { getBatchIterator, run } = setup({ live: true });
    expect(await run("/odom.speed", 42)).toBe("t=42 s: 42");
    // Only the last seconds are read when they hold a message
    expect(getBatchIterator).toHaveBeenCalledTimes(1);
    expect(getBatchIterator.mock.calls[0]![1]).toMatchObject({
      start: { sec: 132 },
      liveHistory: true,
    });
  });

  it("looks further back when a live topic was quiet", async () => {
    const { events, run } = setup({ live: true });
    events.splice(5);
    expect(await run("/odom.speed", 50)).toBe("t=4 s: 4");
  });

  it("ends at once on Stop while a read is pending", async () => {
    const { getBatchIterator, tool: messageAt } = setup({ live: true });
    let started = () => {};
    const reading = new Promise<void>((resolve) => {
      started = resolve;
    });
    getBatchIterator.mockImplementation(() =>
      (async function* () {
        started();
        await new Promise(() => {});
        yield* [];
      })(),
    );
    const controller = new AbortController();
    const running = messageAt.run({ path: "/odom.speed", time_s: 42 }, controller.signal);
    await reading;
    controller.abort(new Error("Stopped"));
    await expect(running).rejects.toThrow("Stopped");
    expect(getBatchIterator).toHaveBeenCalledTimes(1);
  });

  it("doesn't look further back in another source opened meanwhile", async () => {
    const { context, events, getBatchIterator, run } = setup({ live: true });
    events.splice(5);
    getBatchIterator.mockImplementationOnce(() =>
      (async function* () {
        Object.assign(context, { playerState: { ...context.playerState, playerId: "other" } });
        yield* [];
      })(),
    );
    await expect(run("/odom.speed", 50)).rejects.toThrow("Another data source was opened");
    expect(getBatchIterator).toHaveBeenCalledTimes(1);
  });

  it("gives no answer when another source was opened while the last read ran", async () => {
    const { context, events, getBatchIterator, run } = setup({ live: true });
    getBatchIterator.mockImplementationOnce(() =>
      (async function* () {
        yield { type: "message-event" as const, msgEvent: events[42]! };
        Object.assign(context, { playerState: { ...context.playerState, playerId: "other" } });
      })(),
    );
    await expect(run("/odom.speed", 42)).rejects.toThrow("Another data source was opened");
  });

  it("says when a live source has no message or no history", async () => {
    const { events, run } = setup({ live: true });
    events.splice(0, 10);
    expect(await run("/odom.speed", 5)).toBe(
      "No message on /odom at or before 5 s in the history kept of this live source.",
    );
    await expect(setup({ live: true, history: false }).run("/odom", 5)).rejects.toThrow(
      "keeps no history",
    );
  });
});

describe("run_analysis", () => {
  const run = async () =>
    await tool("run_analysis").run(
      { paths: ["/odom.points[:]"], code: "function process() {}" },
      new AbortController().signal,
    );

  it("shows what process() was given when the result is empty", async () => {
    sandbox.result = "{}";
    expect(await run()).toBe(
      [
        "10 messages read, process() called for 10 values. Result: {}",
        `If that's unexpected, check the code against what process() got first: value {"x":0}, path /odom.points[:], t 0`,
      ].join("\n"),
    );
  });

  it("gives only the result when there is one", async () => {
    sandbox.result = "5";
    expect(await run()).toBe("10 messages read, process() called for 10 values. Result: 5");
  });
});

describe("get_schema", () => {
  it("takes a topic for its schema", async () => {
    const run = async (name: string) =>
      await tool("get_schema").run({ schema_name: name }, new AbortController().signal);
    expect(await run("Odom")).toBe("Odom:\n  speed: float64");
    expect(await run("/odom")).toBe("Topic /odom has schema Odom.\nOdom:\n  speed: float64");
    await expect(run("/raw")).rejects.toThrow("Topic /raw has no schema");
    await expect(run("/nope")).rejects.toThrow("Unknown schema: /nope");
  });
});

describe("get_topic_timing", () => {
  it("finds a dropped message as a gap", async () => {
    const result = await tool("get_topic_timing", [4]).run(
      { topics: ["/odom"] },
      new AbortController().signal,
    );
    expect(result).toContain("9 messages");
    expect(result).toContain("typical interval 1000 ms");
    expect(result).toContain("1 gaps over 1.5x");
    expect(result).toContain("largest: 2000 ms after 3 s");
  });
});
