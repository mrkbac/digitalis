// SPDX-License-Identifier: MPL-2.0

import type { Mock } from "vitest";

import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { MessageEvent } from "@digitalis/suite-base/players/types";

import { compact, createAgentTools } from "./tools";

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
