// SPDX-License-Identifier: MPL-2.0

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";
import { useAgentCatalogs } from "@digitalis/suite-base/components/Catalog/agentCatalogs";
import { CatalogRecording } from "@digitalis/suite-base/components/Catalog/types";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { RecentSource } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { PlayerPresence } from "@digitalis/suite-base/players/types";

import { AnalysisItem } from "./sandbox";
import { createStartTools, StartToolsDeps } from "./startTools";

// The sandbox needs a real browser: here it hands back what the code would have been fed.
vi.mock("./sandbox", () => ({
  transpileAnalysis: async (code: string) => code,
  runInSandbox: async (_code: string, items: AsyncIterable<AnalysisItem[]>) => {
    let count = 0;
    let max = -Infinity;
    for await (const batch of items) {
      for (const item of batch) {
        count++;
        max = Math.max(max, item.value as number);
      }
    }
    return JSON.stringify({ count, max });
  },
}));

const SEC = 1_000_000_000n;
const T0 = 1_780_000_000n * SEC;

/** An MCAP with `speeds` on /odom, one message per second and per chunk. */
async function writeMcap(speeds: number[]): Promise<Blob> {
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer, chunkSize: 1 });
  await writer.start({ library: "", profile: "" });
  const schemaId = await writer.registerSchema({
    name: "pkg/Odom",
    encoding: "jsonschema",
    data: new Uint8Array(),
  });
  const channelId = await writer.registerChannel({
    topic: "/odom",
    schemaId,
    messageEncoding: "json",
    metadata: new Map(),
  });
  for (const [i, speed] of speeds.entries()) {
    const logTime = T0 + BigInt(i) * SEC;
    await writer.addMessage({
      channelId,
      sequence: i,
      logTime,
      publishTime: logTime,
      data: new TextEncoder().encode(JSON.stringify({ speed })),
    });
  }
  await writer.end();
  return new Blob([new Uint8Array(buffer.get())]);
}

function recording(name: string, extra: Partial<CatalogRecording> = {}): CatalogRecording {
  return {
    id: name,
    name,
    source: { type: "local-file", path: name },
    start: { sec: 1_780_000_000, nsec: 0 },
    end: { sec: 1_780_000_099, nsec: 0 },
    topics: [{ name: "/odom", schema: "pkg/Odom", messages: 100 }],
    ...extra,
  };
}

function setup({ recents = [] }: { recents?: RecentSource[] } = {}) {
  let state = {
    playerState: { playerId: "", presence: PlayerPresence.NOT_PRESENT },
    sortedTopics: [],
  } as unknown as MessagePipelineContext;
  const listeners = new Set<(s: MessagePipelineContext) => void>();
  const deps: StartToolsDeps = {
    getPipeline: () => state,
    subscribePipeline: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getRecents: () => recents,
    selectRecent: vi.fn(),
    selectSource: vi.fn(),
    getTimeZone: () => "UTC",
    setOpening: vi.fn(),
    setProgress: vi.fn(),
  };
  const tools = new Map(createStartTools(deps).map((tool) => [tool.name, tool]));
  const run = async (name: string, input: Record<string, unknown>) =>
    await tools.get(name)!.run(input, new AbortController().signal);
  const emit = (next: Partial<MessagePipelineContext["playerState"]>) => {
    state = { ...state, playerState: { ...state.playerState, ...next } };
    listeners.forEach((fn) => {
      fn(state);
    });
  };
  return { deps, run, emit };
}

describe("start tools", () => {
  const slow = Array.from({ length: 100 }, () => 1);
  const fast = Array.from({ length: 100 }, (_, i) => (i === 70 ? 9 : 2));

  beforeEach(async () => {
    const files: Record<string, Blob> = {
      "slow.mcap": await writeMcap(slow),
      "fast.mcap": await writeMcap(fast),
    };
    useAgentCatalogs.setState({
      catalogs: {
        drives: {
          name: "drives",
          indexing: false,
          recordings: [
            recording("slow.mcap"),
            recording("fast.mcap"),
            recording("bag.bag", { topics: [] }),
          ],
          open: vi.fn(async () => {}),
          getFile: async (r) => files[r.name],
        },
      },
    });
  });

  it("finds recordings by their summaries and joins a recent to its catalog row", async () => {
    const { run } = setup({
      recents: [
        { id: "x", title: "fast.mcap", type: "file", lastOpened: 0 },
        {
          id: "y",
          title: "ws://localhost:8765",
          type: "connection",
          sourceId: "foxglove-websocket",
        },
      ],
    });
    const text = (await run("find_recordings", {
      query: "topic:/odom",
      with_topics: true,
    })) as string;
    expect(text).toContain('Catalog "drives": 3 recordings');
    expect(text).toContain("2 of 4 recordings match");
    expect(text).toMatch(/fast\.mcap · catalog "drives" .*last opened/);
    expect(text).toContain("  /odom (pkg/Odom, 100 msgs)");
    expect(text).not.toContain("localhost");
  });

  it("samples a few chunks per file, or reads them all in full", async () => {
    const { deps, run } = setup();
    const sampled = (await run("search_recordings", {
      query: "topic:/odom",
      paths: ["/odom.speed"],
      code: "…",
    })) as string;
    // 24 of 100 one-message chunks per file.
    expect(sampled).toContain('slow.mcap: {"count":24,"max":1}');
    expect(deps.setProgress).toHaveBeenCalledWith({
      tool: "search_recordings",
      fraction: 0.5,
      text: "fast.mcap · 2 of 2 files",
    });
    expect(deps.setProgress).toHaveBeenLastCalledWith(undefined);
    const full = (await run("search_recordings", {
      query: "fast",
      paths: ["/odom.speed"],
      code: "…",
      mode: "full",
    })) as string;
    expect(full).toContain('fast.mcap: {"count":100,"max":9}');
  });

  it("skips files it can't read without opening them", async () => {
    const { run } = setup();
    const text = (await run("search_recordings", {
      query: "bag",
      paths: ["/odom.speed"],
      code: "…",
    })) as string;
    expect(text).toContain("bag.bag: skipped, only MCAP files");
  });

  it("opens a URL and waits until the source is open", async () => {
    const { deps, run, emit } = setup();
    const opening = run("open_source", { url: "ws://localhost:8765" });
    await Promise.resolve();
    expect(deps.selectSource).toHaveBeenCalledWith("foxglove-websocket", {
      type: "connection",
      params: { url: "ws://localhost:8765" },
    });
    expect(deps.setOpening).toHaveBeenLastCalledWith({ opening: true });
    emit({
      playerId: "p1",
      presence: PlayerPresence.PRESENT,
      name: "ws://localhost:8765",
      activeData: { startTime: { sec: 0, nsec: 0 }, endTime: { sec: 90, nsec: 0 } },
    } as Partial<MessagePipelineContext["playerState"]>);
    expect(await opening).toContain("Opened ws://localhost:8765: 1m 30s");
    expect(deps.setOpening).toHaveBeenLastCalledWith({ opening: false });
  });
});
