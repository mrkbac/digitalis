// SPDX-License-Identifier: MPL-2.0

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";
import { useAgentCatalogs } from "@digitalis/suite-base/components/Catalog/agentCatalogs";
import { CatalogRecording } from "@digitalis/suite-base/components/Catalog/types";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { RecentSource } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { PlayerPresence } from "@digitalis/suite-base/players/types";

import { AnalysisItem } from "./sandbox";
import { createStartTools, StartToolsDeps, toolsForSource } from "./startTools";

const sandbox = vi.hoisted(() => ({ failOnMax: undefined as number | undefined }));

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
    if (max === sandbox.failOnMax) {
      throw new Error("The analysis code failed: boom");
    }
    return JSON.stringify({ count, max });
  },
}));

/** Remote recordings, by URL, served from memory. */
const served = vi.hoisted(() => new Map<string, Blob>());
vi.mock("@digitalis/suite-base/players/IterablePlayer/Mcap/RemoteFileReadable", async () => {
  const { BlobReadable } = await import("@digitalis/mcap-core");
  return {
    RemoteFileReadable: class {
      #inner: InstanceType<typeof BlobReadable>;
      public constructor(url: string) {
        this.#inner = new BlobReadable(served.get(url)!);
      }
      public async open() {}
      public close() {}
      public async size() {
        return await this.#inner.size();
      }
      public async read(offset: bigint, size: bigint) {
        return await this.#inner.read(offset, size);
      }
    },
  };
});

/** Live recordings saved to disk, as the recorder's listing returns them. */
const liveListing = vi.hoisted(() => ({ files: [] as File[] }));
vi.mock("@digitalis/suite-base/players/liveHistory/liveRecordings", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listLiveRecordings: async () =>
    liveListing.files.map((file) => ({
      name: file.name,
      sizeBytes: file.size,
      lastModified: file.lastModified,
      location: "browser",
      active: false,
      file: async () => file,
      handle: { name: file.name, getFile: async () => file } as unknown as FileSystemFileHandle,
      remove: async () => {},
    })),
}));

const SEC = 1_000_000_000n;
const T0 = 1_780_000_000n * SEC;

/** An MCAP with `speeds` on /odom, one message per second and per chunk. */
async function writeMcap(
  speeds: number[],
  options: Partial<ConstructorParameters<typeof McapWriter>[0]> = {},
): Promise<Blob> {
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer, chunkSize: 1, ...options });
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
  let selections = 0;
  let state = {
    playerState: { playerId: "", presence: PlayerPresence.NOT_PRESENT },
    sortedTopics: [],
  } as unknown as MessagePipelineContext;
  const deps: StartToolsDeps = {
    getPipeline: () => state,
    getRecents: () => recents,
    selectRecent: vi.fn(() => {
      selections++;
    }),
    selectSource: vi.fn(() => {
      selections++;
    }),
    getSelectionCount: () => selections,
    getTimeZone: () => "UTC",
    setOpening: vi.fn(),
    offerReopen: vi.fn(),
    setProgress: vi.fn(),
  };
  const tools = new Map(createStartTools(deps).map((tool) => [tool.name, tool]));
  const run = async (name: string, input: Record<string, unknown>) =>
    await tools.get(name)!.run(input, new AbortController().signal);
  const emit = (next: Partial<MessagePipelineContext["playerState"]>) => {
    state = { ...state, playerState: { ...state.playerState, ...next } };
  };
  const selectByUser = () => {
    selections++;
  };
  return { deps, tools, run, emit, selectByUser };
}

describe("start tools", () => {
  const slow = Array.from({ length: 100 }, () => 1);
  const fast = Array.from({ length: 100 }, (_, i) => (i === 70 ? 9 : 2));

  let files: Record<string, Blob>;
  let slowReadable = true;
  beforeEach(async () => {
    liveListing.files = [];
    sandbox.failOnMax = undefined;
    slowReadable = true;
    files = {
      "slow.mcap": await writeMcap(slow),
      "fast.mcap": await writeMcap(fast),
    };
    useAgentCatalogs.setState({
      catalogs: {
        drives: {
          key: "drives",
          name: "drives",
          indexing: false,
          recordings: [
            recording("slow.mcap"),
            recording("fast.mcap"),
            recording("bag.bag", { topics: [] }),
          ],
          open: vi.fn(async () => {}),
          getFile: async (r) => new File([files[r.name]!], r.name, { lastModified: 1 }),
          canRead: async (r) => r.name !== "slow.mcap" || slowReadable,
        },
      },
    });
  });

  it("finds recordings by their summaries, a recent apart from a catalog file of its name", async () => {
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
    expect(text).toContain("2 of 5 recordings match");
    expect(text).toMatch(/fast\.mcap · catalog "drives"/);
    const byName = (await run("find_recordings", { query: "fast" })) as string;
    expect(byName).toContain("2 of 5 recordings match");
    expect(byName).toMatch(/fast\.mcap · recent · .*last opened/);
    expect(text).toContain("  /odom (pkg/Odom, 100 msgs)");
    expect(text).not.toContain("localhost");
    expect(text).not.toContain("GPS spread");
  });

  it("tags recordings whose GPS fixes spread out as moving, with the spread", async () => {
    useAgentCatalogs.setState({
      catalogs: {
        drives: {
          key: "drives",
          name: "drives",
          indexing: false,
          recordings: [
            recording("moving.mcap", {
              tracks: [
                {
                  topic: "/fix",
                  points: [
                    [11, 48],
                    [11, 48.02],
                  ],
                },
              ],
            }),
            recording("parked.mcap", { tracks: [{ topic: "/fix", points: [[11, 48]] }] }),
          ],
          open: vi.fn(async () => {}),
        },
      },
    });
    const { run } = setup();
    const text = (await run("find_recordings", { query: "has:movement" })) as string;
    expect(text).toContain("1 of 2 recordings match");
    expect(text).toMatch(/moving\.mcap · .*has gps,movement · GPS spread 2\.2 km/);
    expect(await run("find_recordings", { query: "parked" })).toContain("GPS spread 0 m");
  });

  it("finds and reads live sessions saved to disk, saying data may be missing", async () => {
    const name = "live-2026-11-07T10-30-00-123-k3f9@robot.local_8765.mcap";
    liveListing.files = [new File([await writeMcap(fast)], name, { lastModified: 1 })];
    const { tools, run } = setup();
    const text = (await run("find_recordings", { query: "machine:robot" })) as string;
    expect(text).toMatch(/Catalog "Live recordings": 1 recordings\. .*Not every session is here/);
    expect(text).toContain("1 of 4 recordings match");
    // Titled by its machine, so the file name a link needs comes along
    expect(text).toContain(`file ${name}`);
    const found = (await run("search_recordings", {
      query: "machine:robot",
      paths: ["/odom.speed"],
      code: "…",
      mode: "full",
    })) as string;
    expect(found).toContain('{"count":100,"max":9}');

    // Stopped: the tool ends and the last listing stays.
    const stopped = new AbortController();
    stopped.abort();
    await expect(tools.get("find_recordings")!.run({}, stopped.signal)).rejects.toThrow();
    expect(await run("find_recordings", { query: "machine:robot" })).toContain("1 of 4");

    // Deleted since: the agent no longer lists it.
    liveListing.files = [];
    expect(await run("find_recordings", {})).not.toContain("Live recordings");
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

  it("reads a file again once it changed", async () => {
    const { run } = setup();
    const search = async () =>
      (await run("search_recordings", {
        query: "slow",
        paths: ["/odom.speed"],
        code: "…",
      })) as string;
    expect(await search()).toContain('"max":1}');
    files["slow.mcap"] = await writeMcap(Array.from({ length: 120 }, () => 3));
    expect(await search()).toContain('"max":3}');
  });

  it("reads a remote file every time: a URL can serve a new file of the same size", async () => {
    served.set("https://example.com/example.mcap", await writeMcap([1, 1]));
    useAgentCatalogs.setState({
      catalogs: {
        remote: {
          key: "remote",
          name: "remote",
          indexing: false,
          recordings: [
            recording("example.mcap", {
              source: { type: "remote-file", url: "https://example.com/example.mcap" },
            }),
          ],
          open: vi.fn(async () => {}),
        },
      },
    });
    const { run } = setup();
    const search = async () =>
      (await run("search_recordings", {
        query: "example",
        paths: ["/odom.speed"],
        code: "…",
        mode: "full",
      })) as string;
    expect(await search()).toContain('example.mcap: {"count":2,"max":1}');
    served.set("https://example.com/example.mcap", await writeMcap([1, 2]));
    expect(await search()).toContain('example.mcap: {"count":2,"max":2}');
  });

  it("keeps one file's code error to that file", async () => {
    sandbox.failOnMax = 1;
    const { run } = setup();
    const text = (await run("search_recordings", {
      query: "topic:/odom",
      paths: ["/odom.speed"],
      code: "…",
      mode: "full",
    })) as string;
    expect(text).toContain("slow.mcap: skipped, The analysis code failed: boom");
    expect(text).toContain('fast.mcap: {"count":100,"max":9}');
  });

  it("reads a file without an index by building one first", async () => {
    const whole = await writeMcap(fast);
    // Cut off: no footer, so no summary to read the index from.
    files["cut.mcap"] = whole.slice(0, whole.size - 100);
    useAgentCatalogs.setState((state) => ({
      catalogs: {
        drives: {
          ...state.catalogs.drives!,
          recordings: [recording("cut.mcap", { noSummary: true })],
        },
      },
    }));
    const { run } = setup();
    const text = (await run("search_recordings", {
      query: "cut",
      paths: ["/odom.speed"],
      code: "…",
    })) as string;
    expect(text).toContain(
      'cut.mcap: {"count":24,"max":9} (it had no index: read in full to build one)',
    );
  });

  it("rebuilds the index of a summary without chunk indexes, and says what a rebuild left out", async () => {
    files["nochunks.mcap"] = await writeMcap(fast, { useChunkIndex: false });
    const whole = await writeMcap(fast);
    // Cut inside the data: the last chunk is lost
    files["torn.mcap"] = whole.slice(0, Math.floor(whole.size / 2));
    useAgentCatalogs.setState((state) => ({
      catalogs: {
        drives: {
          ...state.catalogs.drives!,
          recordings: [recording("nochunks.mcap"), recording("torn.mcap", { noSummary: true })],
        },
      },
    }));
    const { run } = setup();
    const search = async (query: string) =>
      (await run("search_recordings", {
        query,
        paths: ["/odom.speed"],
        code: "…",
        mode: "full",
      })) as string;
    expect(await search("nochunks")).toContain(
      'nochunks.mcap: {"count":100,"max":9} (it had no index: read in full to build one)',
    );
    expect(await search("torn")).toMatch(
      /torn\.mcap: \{"count":\d+,"max":\d\} \(it had no index: read in full to build one; INCOMPLETE, .* unreadable at the end left out\)/,
    );
  });

  it("reads a recent https MCAP URL, rebuilding a missing index only in mode full", async () => {
    served.set("https://example.com/example.mcap", await writeMcap([1, 2]));
    const whole = await writeMcap(fast);
    served.set("https://example.com/cut.mcap", whole.slice(0, whole.size - 100));
    useAgentCatalogs.setState({ catalogs: {} });
    const recent = (url: string, id: string): RecentSource => ({
      id,
      title: url,
      type: "connection",
      sourceId: "remote-file",
    });
    const { run } = setup({
      recents: [
        recent("https://example.com/example.mcap", "a"),
        recent("https://example.com/catalog", "b"),
        recent("https://example.com/cut.mcap", "c"),
      ],
    });
    const search = async (query: string, mode: string) =>
      (await run("search_recordings", {
        query,
        paths: ["/odom.speed"],
        code: "…",
        mode,
      })) as string;
    expect(await search("example.mcap", "full")).toContain('example.mcap: {"count":2,"max":2}');
    expect(await search("catalog", "full")).toContain("catalog: skipped, only MCAP files");
    expect(await search("cut", "sample")).toContain(
      "cut.mcap: skipped, it has no index, and mode sample doesn't download a whole remote file to build one: mode full does",
    );
    expect(await search("cut", "full")).toContain(
      'cut.mcap: {"count":100,"max":9} (it had no index: read in full to build one)',
    );
  });

  it("reads a recent local file through its handle, or says it needs permission", async () => {
    const file = new File([await writeMcap(fast)], "example.mcap", { lastModified: 1 });
    let permission = "granted";
    const handle = {
      queryPermission: async () => permission,
      getFile: async () => file,
    } as unknown as FileSystemFileHandle;
    const { run } = setup({
      recents: [
        { id: "x", title: "example.mcap", type: "file", handles: [handle] },
        { id: "z", title: "dropped.mcap", type: "file" },
      ],
    });
    const search = async () =>
      (await run("search_recordings", {
        query: "example",
        paths: ["/odom.speed"],
        code: "…",
        mode: "full",
      })) as string;
    expect(await search()).toContain('example.mcap: {"count":100,"max":9}');
    expect(
      await run("search_recordings", {
        ids: [
          /(r\d+): dropped\.mcap/.exec(
            (await run("find_recordings", { query: "dropped" })) as string,
          )![1]!,
        ],
        paths: ["/odom.speed"],
        code: "…",
      }),
    ).toContain("dropped.mcap: skipped, the browser kept no access to this recent file");
    permission = "prompt";
    expect(await search()).toContain(
      "example.mcap: skipped, the browser needs the user's permission to read it again",
    );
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

  it("lists each recording of several files, and doesn't read only the first one", async () => {
    const [first, second, third] = ["map.mcap", "a.mcap", "b.mcap"].map(
      (name) => `https://example.com/${name}`,
    ) as [string, string, string];
    useAgentCatalogs.setState({
      catalogs: {
        served: {
          key: "served",
          name: "served",
          indexing: false,
          recordings: [
            recording("a", {
              source: { type: "remote-file", url: first, urls: [first, second] },
            }),
            recording("b", { source: { type: "remote-file", url: first, urls: [first, third] } }),
          ],
          open: vi.fn(async () => {}),
        },
      },
    });
    const { run } = setup({
      recents: [
        {
          id: "recent",
          type: "connection",
          sourceId: "remote-file",
          title: "map.mcap, a.mcap",
          name: "Outdoor run",
          urls: [first, second],
        },
      ],
    });
    const search = async (query: string) =>
      await run("search_recordings", { query, paths: ["/odom.speed"], code: "…" });
    const text = await search("topic:/odom");
    expect(text).toContain("a: skipped, it consists of several files");
    expect(text).toContain("b: skipped, it consists of several files");
    expect(await search("outdoor")).toContain("Outdoor run: skipped, it consists of several files");
  });

  it("opens a catalog's recording through the catalog, with its layout and the selection check", async () => {
    const example = recording("example.mcap", {
      source: { type: "remote-file", url: "https://example.com/example.mcap" },
      layoutUrl: "https://example.com/layout.json",
    });
    const catalog = {
      key: "remote",
      name: "remote",
      indexing: false,
      recordings: [example],
      open: vi.fn(async () => {}),
    };
    useAgentCatalogs.setState({ catalogs: { remote: catalog } });
    const { run } = setup();
    const id = /(r\d+): example\.mcap/.exec((await run("find_recordings", {})) as string)![1]!;
    void run("open_source", { id });
    await vi.waitFor(() => {
      expect(catalog.open).toHaveBeenCalledWith(
        expect.objectContaining({ layoutUrl: "https://example.com/layout.json" }),
        { canSelect: expect.any(Function) },
      );
    });
  });

  it("asks before opening only when it would replace an open source", () => {
    const { tools, emit } = setup();
    const confirm = tools.get("open_source")!.confirm!;
    expect(confirm({ url: "ws://localhost:8765" })).toBeUndefined();
    emit({ presence: PlayerPresence.PRESENT, name: "example.mcap" });
    expect(confirm({ url: "ws://localhost:8765" })).toEqual({
      summary: "Open ws://localhost:8765, replacing example.mcap",
    });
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
    const result = await opening;
    expect(result).toContain("Opened ws://localhost:8765: 1m 30s");
    expect(result).not.toContain("Another source");
    expect(deps.setOpening).toHaveBeenLastCalledWith({ opening: false });
  });

  it("doesn't let a link pick the source", async () => {
    const { run, deps } = setup();
    await expect(
      run("open_source", { url: "https://viewer.example/?ds=sample-boreas&ds.url=ws://a:1" }),
    ).rejects.toThrow("Not a URL the app can open");
    expect(deps.selectSource).not.toHaveBeenCalled();
  });

  it("says the duration is only what is indexed so far while indexing runs", async () => {
    const { run, emit } = setup();
    const opening = run("open_source", { url: "https://example.com/example.mcap" });
    await Promise.resolve();
    emit({
      playerId: "p1",
      presence: PlayerPresence.PRESENT,
      name: "example.mcap",
      alerts: [{ severity: "info", message: "Indexing this file: 10% read", indexing: true }],
      activeData: { startTime: { sec: 0, nsec: 0 }, endTime: { sec: 90, nsec: 0 } },
    } as unknown as Partial<MessagePipelineContext["playerState"]>);
    const result = await opening;
    expect(result).toContain("Opened example.mcap: 1m 30s so far");
    expect(result).toContain("Still indexing (Indexing this file: 10% read)");
    expect(result).not.toContain("Alerts:");
  });

  it("says when the user selected another source while it opened", async () => {
    const { run, emit, selectByUser } = setup();
    const opening = run("open_source", { url: "ws://localhost:8765" });
    await Promise.resolve();
    selectByUser();
    emit({
      playerId: "p2",
      presence: PlayerPresence.PRESENT,
      name: "other.mcap",
      activeData: { startTime: { sec: 0, nsec: 0 }, endTime: { sec: 1, nsec: 0 } },
    } as Partial<MessagePipelineContext["playerState"]>);
    expect(await opening).toContain("Another source was opened or closed (by the user)");
  });

  it("lets a source the user opens while the file is read win, and then opens nothing", async () => {
    const { run, emit, selectByUser } = setup();
    const id = /(r\d+): slow\.mcap/.exec((await run("find_recordings", {})) as string)![1]!;
    let finishRead: (() => void) | undefined;
    let selected = false;
    useAgentCatalogs.getState().catalogs.drives!.open = async (_recording, options) => {
      await new Promise<void>((resolve) => {
        finishRead = resolve;
      });
      selected = options?.canSelect?.() !== false;
    };
    const opening = run("open_source", { id });
    await vi.waitFor(() => {
      expect(finishRead).toBeDefined();
    });
    selectByUser();
    emit({
      playerId: "p2",
      presence: PlayerPresence.PRESENT,
      name: "other.mcap",
      activeData: { startTime: { sec: 0, nsec: 0 }, endTime: { sec: 1, nsec: 0 } },
    } as Partial<MessagePipelineContext["playerState"]>);
    expect(await opening).toContain("Another source was opened or closed (by the user)");
    finishRead!();
    await Promise.resolve();
    expect(selected).toBe(false);
  });

  it("opens nothing when the file read ends right after the user opened a source", async () => {
    const { run, selectByUser } = setup();
    const id = /(r\d+): slow\.mcap/.exec((await run("find_recordings", {})) as string)![1]!;
    let finishRead: (() => void) | undefined;
    let selected = false;
    useAgentCatalogs.getState().catalogs.drives!.open = async (_recording, options) => {
      await new Promise<void>((resolve) => {
        finishRead = resolve;
      });
      selected = options?.canSelect?.() !== false;
    };
    const opening = run("open_source", { id });
    await vi.waitFor(() => {
      expect(finishRead).toBeDefined();
    });
    // Before the next poll could see it.
    selectByUser();
    finishRead!();
    expect(await opening).toContain("Another source was opened or closed (by the user)");
    expect(selected).toBe(false);
  });

  it("opens nothing when the user opens a source while it checks the file can be read", async () => {
    const { run, selectByUser } = setup();
    const id = /(r\d+): slow\.mcap/.exec((await run("find_recordings", {})) as string)![1]!;
    const catalog = useAgentCatalogs.getState().catalogs.drives!;
    catalog.canRead = async () => {
      selectByUser();
      return true;
    };
    expect(await run("open_source", { id })).toContain("Another source was opened or closed");
    expect(catalog.open).not.toHaveBeenCalled();
  });

  it("offers a Reopen button instead of opening a file it may no longer read", async () => {
    slowReadable = false;
    const { deps, run } = setup();
    const id = /(r\d+): slow\.mcap/.exec((await run("find_recordings", {})) as string)![1]!;
    expect(await run("open_source", { id })).toContain('A "Reopen" button is showing');
    expect(deps.offerReopen).toHaveBeenCalledWith("slow.mcap", expect.any(Function));
    expect(deps.setOpening).not.toHaveBeenCalled();
    const catalog = useAgentCatalogs.getState().catalogs.drives!;
    vi.mocked(deps.offerReopen).mock.calls[0]![1]();
    expect(catalog.open).toHaveBeenCalled();
  });

  it("offers only the tools that work with nothing open", () => {
    const tools = [{ name: "find_recordings" }, { name: "get_overview" }, { name: "get_messages" }];
    expect(toolsForSource(tools, { sourceOpen: false }).map((t) => t.name)).toEqual([
      "find_recordings",
      "get_overview",
    ]);
    expect(toolsForSource(tools, { sourceOpen: true })).toHaveLength(3);
  });

  it("opens nothing once stopped", async () => {
    const { deps } = setup();
    const tool = createStartTools(deps).find((t) => t.name === "open_source")!;
    const controller = new AbortController();
    controller.abort();
    await expect(tool.run({ url: "ws://localhost:8765" }, controller.signal)).rejects.toThrow();
    expect(deps.selectSource).not.toHaveBeenCalled();
  });

  it("opens nothing when stopped while checking the file can be read", async () => {
    const { deps, run } = setup();
    const id = /(r\d+): slow\.mcap/.exec((await run("find_recordings", {})) as string)![1]!;
    const controller = new AbortController();
    const catalog = useAgentCatalogs.getState().catalogs.drives!;
    catalog.canRead = async () => {
      controller.abort();
      return false;
    };
    const tool = createStartTools(deps).find((t) => t.name === "open_source")!;
    await expect(tool.run({ id }, controller.signal)).rejects.toThrow();
    expect(deps.offerReopen).not.toHaveBeenCalled();
    expect(catalog.open).not.toHaveBeenCalled();
  });
});
