// SPDX-License-Identifier: MPL-2.0

import { toSec } from "@foxglove/rostime";
import * as _ from "lodash-es";

import { formatByteSize } from "@digitalis/den/format";
import {
  BlobReadable,
  ChunkCache,
  type McapIndexedReader,
  type McapTypes,
  openCachedMcapReader,
} from "@digitalis/mcap-core";
import { loadDecompressHandlers, parseChannel } from "@digitalis/mcap-support";
import { MessagePath } from "@digitalis/message-path";
import {
  AgentCatalog,
  LIVE_CATALOG_KEY,
  useAgentCatalogs,
} from "@digitalis/suite-base/components/Catalog/agentCatalogs";
import { pickChunks } from "@digitalis/suite-base/components/Catalog/sampleRecording";
import {
  CatalogSort,
  filterRecordings,
  MOVING_METERS,
  recordingKinds,
  SortKey,
  sortRecordings,
} from "@digitalis/suite-base/components/Catalog/search";
import { trackSpanMeters } from "@digitalis/suite-base/components/Catalog/track";
import { CatalogRecording } from "@digitalis/suite-base/components/Catalog/types";
import { loadLiveAgentCatalog } from "@digitalis/suite-base/components/Catalog/useLiveCatalog";
import { simpleGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/simpleGetMessagePathDataItems";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { DataSourceArgs, RecentSource } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { RemoteFileReadable } from "@digitalis/suite-base/players/IterablePlayer/Mcap/RemoteFileReadable";
import { scanWithIndexCache } from "@digitalis/suite-base/players/IterablePlayer/Mcap/mcapIndexCache";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { abortable } from "@digitalis/suite-base/util/abortable";
import { detectConnection, splitRecentTitle } from "@digitalis/suite-base/util/recentSources";
import { canReadHandles } from "@digitalis/suite-base/util/reopenFiles";

import type { ToolProgress } from "./agentStatus";
import { AnalysisItem, runInSandbox, transpileAnalysis } from "./sandbox";
import {
  AgentTool,
  ANALYSIS_TIMEOUT_MS,
  approxBytes,
  BATCH_BYTES,
  BATCH_ITEMS,
  capText,
  indexingNote,
  numberArg,
  optionalString,
  parseToolPath,
  stringArg,
  stringList,
} from "./tools";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_TOPICS_LISTED = 60;
/** Chunks read per file in sample mode, spread evenly over the file. */
const SAMPLE_CHUNKS = 24;
const MAX_SAMPLE_FILES = 200;
const MAX_FULL_FILES = 20;
const MAX_RESULT_CHARS_PER_FILE = 600;
const OPEN_TIMEOUT_MS = 60_000;
/** How often open_source looks whether its source is open. */
const OPEN_POLL_MS = 100;
/** Progress updates at most this often: a fast file reads thousands of messages a second. */
const PROGRESS_INTERVAL_MS = 100;
/** Results of earlier searches, so a follow-up question reads nothing again. */
const MAX_CACHED_RESULTS = 1000;

/** A recording the agent can name: from a catalog, a recent source, or both. */
type Entry = {
  id: string;
  recording: CatalogRecording;
  catalog?: AgentCatalog;
  recent?: RecentSource;
};

export type StartToolsDeps = {
  /** The current pipeline: it changes with every new data source, also during one answer. */
  getPipeline: () => MessagePipelineContext;
  getRecents: () => readonly RecentSource[];
  selectRecent: (id: string) => void;
  selectSource: (sourceId: string, args?: DataSourceArgs) => void;
  /** Selections so far (PlayerSelection's), to notice one made after this tool's own. */
  getSelectionCount?: () => number;
  getTimeZone: () => string | undefined;
  /** Set while open_source waits for its source, so the chat goes on across the change. */
  setOpening: (state: { opening: boolean }) => void;
  /** Offer a button that reopens a file whose read permission expired: asking needs a click. */
  offerReopen: (title: string, reopen: () => void) => void;
  /** How far search_recordings is; undefined once it ends. */
  setProgress: (progress: ToolProgress | undefined) => void;
};

/** Short ids that stay the same for the session, so the model can name a recording again. */
const ids = new Map<string, string>();
function shortId(key: string): string {
  let id = ids.get(key);
  if (id == undefined) {
    id = `r${ids.size + 1}`;
    ids.set(key, id);
  }
  return id;
}

/**
 * Catalog recordings first, then recent sources. A recent stays its own row even when a catalog
 * file has its name: recents keep only the name, which doesn't tell two folders' files apart.
 */
export function listEntries(
  catalogs: readonly AgentCatalog[],
  recents: readonly RecentSource[],
): Entry[] {
  const entries: Entry[] = [];
  const seen = new Set<string>();
  for (const catalog of catalogs) {
    for (const recording of catalog.recordings) {
      const source = recording.source;
      const key =
        source.type === "local-file"
          ? `${catalog.key}/${source.path}`
          : source.type === "remote-file" && source.urls
            ? source.urls.join(" ")
            : source.url;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      entries.push({ id: shortId(`catalog:${key}`), recording, catalog });
    }
  }
  for (const recent of recents) {
    const url = recent.type === "connection" ? recent.title : undefined;
    const name = recent.name ?? splitRecentTitle(recent.title).primary;
    entries.push({
      id: shortId(`recent:${recent.id}`),
      recording: {
        id: recent.id,
        name,
        source:
          url != undefined && recent.sourceId === "foxglove-websocket"
            ? { type: "foxglove-websocket", url }
            : {
                type: "remote-file",
                url: recent.urls?.[0] ?? url ?? recent.title,
                urls: recent.urls && recent.urls.length > 1 ? [...recent.urls] : undefined,
              },
      },
      recent,
    });
  }
  return entries;
}

function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s % 60}s` : `${s}s`;
}

function describeEntry(
  entry: Entry,
  { timeZone, withTopics }: { timeZone: string | undefined; withTopics: boolean },
): string {
  const { recording: r, catalog, recent } = entry;
  const parts = [`${entry.id}: ${r.name}`];
  parts.push(
    catalog
      ? `catalog "${catalog.name}"`
      : recent?.type === "connection"
        ? `recent connection ${recent.title}`
        : "recent",
  );
  if (r.start) {
    parts.push(`starts ${new Date(toSec(r.start) * 1000).toLocaleString("en-GB", { timeZone })}`);
  }
  if (r.start && r.end) {
    parts.push(formatDuration(toSec(r.end) - toSec(r.start)));
  }
  if (r.size != undefined) {
    parts.push(formatByteSize(r.size));
  }
  if (r.topics) {
    parts.push(`${r.topics.length} topics`);
  }
  const kinds = recordingKinds(r);
  if (kinds.length > 0) {
    parts.push(`has ${kinds.join(",")}`);
  }
  const span = trackSpanMeters(r.tracks);
  if (span != undefined) {
    parts.push(
      `GPS spread ${span < 1000 ? `${Math.round(span)} m` : `${(span / 1000).toFixed(1)} km`}`,
    );
  }
  if (r.events && r.events.length > 0) {
    parts.push(`${r.events.length} events`);
  }
  if (r.machine != undefined) {
    parts.push(`machine ${r.machine}`);
  }
  // What a link names to open this recording (see the help text); a live title is its machine
  const fileName = r.source.type === "local-file" ? r.source.path.split("/").at(-1) : undefined;
  if (catalog && fileName != undefined && fileName !== r.name) {
    parts.push(`file ${fileName}`);
  }
  if (r.noSummary === true) {
    parts.push("no summary");
  }
  if (r.error != undefined) {
    parts.push(`unreadable: ${r.error}`);
  }
  if (recent?.lastOpened != undefined) {
    parts.push(`last opened ${new Date(recent.lastOpened).toLocaleString("en-GB", { timeZone })}`);
  }
  const line = parts.join(" · ");
  if (!withTopics || !r.topics) {
    return line;
  }
  const topics = r.topics
    .slice(0, MAX_TOPICS_LISTED)
    .map(
      (t) => `  ${t.name} (${t.schema}${t.messages != undefined ? `, ${t.messages} msgs` : ""})`,
    );
  const more =
    r.topics.length > MAX_TOPICS_LISTED
      ? [`  …${r.topics.length - MAX_TOPICS_LISTED} more topics`]
      : [];
  return [line, ...topics, ...more].join("\n");
}

function catalogStatus(catalogs: readonly AgentCatalog[], recents: number): string {
  const lines = catalogs.map(
    (c) =>
      `Catalog "${c.name}": ${c.recordings.length} recordings${c.indexing ? " (still indexing, more may come)" : ""}${c.note != undefined ? `. ${c.note}` : ""}`,
  );
  if (catalogs.length === 0) {
    lines.push(
      "No catalog is loaded: the user can add a folder of recordings, or a catalog URL, in the start page's Catalog tab.",
    );
  }
  lines.push(`${recents} recent sources.`);
  return lines.join("\n");
}

type Readable = {
  readable: McapTypes.IReadable;
  /** Read over the network: rebuilding its index downloads all of it */
  remote?: boolean;
  /**
   * Changes when the file does, so a cached result of an older version isn't reused. Undefined
   * when nothing tells versions apart (a URL may serve a new file of the same size): no caching.
   */
  revision?: string;
};

/**
 * Reads a recording without opening it as the data source, or says why it can't. `onClose` gets
 * the reader's cleanup before it opens, so a stop or timeout while it opens closes it too.
 */
async function openReadable(
  entry: Entry,
  signal: AbortSignal,
  onClose: (close: () => void) => void,
): Promise<Readable | string> {
  const { recording, catalog, recent } = entry;
  if (recent?.type === "file") {
    const [handle, ...more] = recent.handles ?? [];
    if (more.length > 0) {
      return "only a recent local file opened on its own can be read without opening it";
    }
    if (typeof handle !== "object") {
      return "the browser kept no access to this recent file (e.g. it was dropped in, not picked): open it with open_source";
    }
    if (!(await abortable(canReadHandles([handle]), signal))) {
      return "the browser needs the user's permission to read it again: open it once with open_source";
    }
    const file = await abortable(handle.getFile(), signal);
    return /\.mcap$/i.test(file.name)
      ? { readable: new BlobReadable(file), revision: `${file.size}:${file.lastModified}` }
      : "only MCAP files can be read without opening them";
  }
  if (recording.source.type === "local-file") {
    // The path, not the name: a live recording is titled by its machine.
    if (!/\.mcap$/i.test(recording.source.path)) {
      return "only MCAP files can be read without opening them";
    }
    const file = await abortable(
      catalog?.getFile?.(recording) ?? Promise.resolve(undefined),
      signal,
    );
    return file
      ? {
          readable: new BlobReadable(file),
          revision: file instanceof File ? `${file.size}:${file.lastModified}` : undefined,
        }
      : "the file is no longer in its folder";
  }
  if (recording.source.type === "remote-file" && recording.source.urls) {
    return "it consists of several files, which can only be read together: use get_messages or run_analysis while it is open, and open_source if it isn't";
  }
  if (
    recording.source.type === "remote-file" &&
    (catalog != undefined ||
      (detectConnection(recording.source.url)?.sourceId === "remote-file" &&
        /\.mcap$/i.test(new URL(recording.source.url).pathname)))
  ) {
    // No read-ahead: it would download well past the few chunks a sample reads.
    const remote = new RemoteFileReadable(recording.source.url, {
      readAheadEnabled: false,
      signal,
    });
    onClose(() => {
      remote.close();
    });
    await abortable(remote.open(), signal);
    return { readable: remote, remote: true };
  }
  return recording.source.type === "foxglove-websocket"
    ? "a live connection has no file to read"
    : "only MCAP files (in a catalog, recent local files or recent https URLs) can be read without opening them";
}

/**
 * A reader on the file's own index, or, for a file without one (no summary, cut off, a summary
 * without chunk indexes) when `rebuild` allows it, on an index rebuilt by reading the whole file:
 * slower, but saved for the next time it is read or opened. `note` tells the agent about a rebuild
 * and what it had to leave out.
 */
async function openIndexedReader(
  readable: McapTypes.IReadable,
  decompressHandlers: McapTypes.DecompressHandlers,
  signal: AbortSignal,
  { rebuild }: { rebuild: boolean },
): Promise<{ reader: McapIndexedReader; note: string }> {
  const own = await openCachedMcapReader({
    readable,
    decompressHandlers,
    chunkCache: new ChunkCache(),
  }).catch(() => undefined);
  // Without chunk indexes a reader reads no messages, though the file may hold some
  if (own && (own.chunkIndexes.length > 0 || own.statistics?.messageCount === 0n)) {
    return { reader: own, note: "" };
  }
  if (!rebuild) {
    throw new Error(
      "it has no index, and mode sample doesn't download a whole remote file to build one: mode full does",
    );
  }
  // A read past the file's deadline throws, which ends the scan without saving a partial index.
  const guarded: McapTypes.IReadable = {
    size: async () => await readable.size(),
    read: async (offset, length) => {
      signal.throwIfAborted();
      return await readable.read(offset, length);
    },
  };
  const scanner = await scanWithIndexCache(guarded, decompressHandlers);
  if (scanner.recoveredChunkCount() === 0) {
    throw new Error("it has no index and no chunks to rebuild one from");
  }
  const live = await scanner.openLiveReader(guarded, decompressHandlers, new ChunkCache());
  const { corruptRecords, unreadableBytes, skippedMessages } = scanner.losses();
  const lost = [
    ...(corruptRecords > 0 ? [`${corruptRecords} corrupt records`] : []),
    ...(unreadableBytes > 0n
      ? [`${formatByteSize(Number(unreadableBytes))} unreadable at the end`]
      : []),
    ...(skippedMessages > 0 ? [`${skippedMessages} messages outside chunks`] : []),
  ];
  return {
    reader: live.reader,
    note:
      lost.length > 0
        ? ` (it had no index: read in full to build one; INCOMPLETE, ${lost.join(", ")} left out)`
        : " (it had no index: read in full to build one)",
  };
}

/** The model's code over the values of `paths`, in log time order across all of them. */
async function analyzeReader({
  reader,
  paths,
  code,
  sample,
  startSec,
  signal,
  onFraction,
}: {
  /** How much of this file is read, 0 to 1 */
  onFraction: (fraction: number) => void;
  reader: McapIndexedReader;
  paths: readonly { text: string; parsed: MessagePath }[];
  code: string;
  sample: boolean;
  startSec: number | undefined;
  signal: AbortSignal;
}): Promise<{ read: number; result: string }> {
  const topics = [...new Set(paths.map((path) => path.parsed.topicName))];
  const channels = [...reader.channelsById.values()].filter((c) => topics.includes(c.topic));
  if (channels.length === 0) {
    throw new Error("it has none of these topics");
  }
  const deserializers = new Map(
    channels.map((c) => {
      const schema = reader.schemasById.get(c.schemaId);
      return [
        c.id,
        {
          topic: c.topic,
          schemaName: schema?.name ?? "",
          deserialize: parseChannel({ messageEncoding: c.messageEncoding, schema }).deserialize,
        },
      ];
    }),
  );
  const channelIds = channels.map((c) => c.id);
  const relevant = reader.chunkIndexes.filter((chunk) =>
    channelIds.some((id) => chunk.messageIndexOffsets.has(id)),
  );
  const firstNs = _.min(reader.chunkIndexes.map((chunk) => chunk.messageStartTime));
  const originSec = startSec ?? (firstNs == undefined ? 0 : Number(firstNs) / 1e9);
  const ranges: { startingAt?: bigint; endingAt?: bigint }[] = sample
    ? pickChunks(relevant, channelIds, SAMPLE_CHUNKS).map((chunk) => ({
        startingAt: chunk.messageStartTime,
        endingAt: chunk.messageEndTime,
      }))
    : [{}];
  // A full read goes by time through the topics' chunks; a sample by stretch.
  const fromNs = _.min(relevant.map((chunk) => chunk.messageStartTime)) ?? 0n;
  const spanNs = Number((_.max(relevant.map((chunk) => chunk.messageEndTime)) ?? 0n) - fromNs);
  let read = 0;
  async function* items(): AsyncGenerator<AnalysisItem[]> {
    let batch: AnalysisItem[] = [];
    let batchBytes = 0;
    for (const [rangeIndex, range] of ranges.entries()) {
      onFraction(rangeIndex / ranges.length);
      for await (const record of reader.readMessages({ topics, ...range })) {
        signal.throwIfAborted();
        if (!sample && spanNs > 0) {
          onFraction(Number(record.logTime - fromNs) / spanNs);
        }
        const channel = deserializers.get(record.channelId);
        if (!channel) {
          continue;
        }
        read++;
        const t = Number(record.logTime) / 1e9 - originSec;
        const event = {
          topic: channel.topic,
          schemaName: channel.schemaName,
          receiveTime: { sec: 0, nsec: 0 },
          sizeInBytes: record.data.byteLength,
          message: channel.deserialize(record.data),
        };
        for (const path of paths) {
          for (const value of simpleGetMessagePathDataItems(event, path.parsed)) {
            batch.push({ path: path.text, t, value });
            batchBytes += approxBytes(value);
            if (batch.length >= BATCH_ITEMS || batchBytes >= BATCH_BYTES) {
              yield batch;
              batch = [];
              batchBytes = 0;
            }
          }
        }
      }
    }
    if (batch.length > 0) {
      yield batch;
    }
  }
  const result = await runInSandbox(code, items(), signal, ANALYSIS_TIMEOUT_MS);
  return { read, result };
}

const cache = new Map<string, string>();

/** The tools that work with nothing open: offering the rest only invites calls that fail. */
const NO_SOURCE_TOOLS = new Set([
  "find_recordings",
  "search_recordings",
  "open_source",
  "get_overview",
]);

/** The tools to offer for a round: all of them once a source is open. */
export function toolsForSource<T extends { name: string }>(
  tools: readonly T[],
  { sourceOpen }: { sourceOpen: boolean },
): T[] {
  return sourceOpen ? [...tools] : tools.filter((tool) => NO_SOURCE_TOOLS.has(tool.name));
}

export function createStartTools(deps: StartToolsDeps): AgentTool[] {
  const catalogs = () => Object.values(useAgentCatalogs.getState().catalogs);
  const entries = () => listEntries(catalogs(), deps.getRecents());
  /** Live sessions saved to disk, read when a search needs them; the start page may never show them. */
  const loadLiveRecordings = async (signal: AbortSignal) => {
    let live;
    try {
      live = await loadLiveAgentCatalog(
        "Live recordings",
        (file) => {
          deps.selectSource("mcap-local-file", { type: "file", files: [file] });
        },
        signal,
      );
    } catch {
      signal.throwIfAborted(); // Stop: end the tool, keep the last listing
      return; // e.g. no browser storage: the other catalogs still work
    }
    useAgentCatalogs.setState((state) => {
      const { [LIVE_CATALOG_KEY]: _old, ...others } = state.catalogs;
      // None left (all deleted): drop the old listing too.
      return { catalogs: live ? { ...others, [live.key]: live } : others };
    });
  };
  /** The entries a find_recordings query matches */
  const match = (all: Entry[], query: string) => {
    const matched = new Set(
      filterRecordings(
        all.map((entry) => ({ ...entry.recording, id: entry.id })),
        query,
        deps.getTimeZone(),
      ).map((r) => r.id),
    );
    return all.filter((entry) => matched.has(entry.id));
  };

  const find: AgentTool = {
    name: "find_recordings",
    description: [
      "Search the user's recordings without opening them: the catalogs on the start page (folders of recordings, catalog URLs), live sessions saved to disk, and recent sources.",
      "Matches on what each file's summary says (topics, schemas, times, size, events), which costs nothing to read.",
      "Use it first for any question about which recording to open or search, also while a recording is open.",
      "`query` uses the catalog's search syntax: space-separated terms that must all match:",
      "free text (name, path, machine), `topic:/name`, `schema:Name`, `path:dir/`, `machine:name`, `since:2026-11-01`, `until:2026-11-30`,",
      "`duration>5m`, `size<2GB`, `status:error|nosummary|ok`, `has:image|gps|movement|pointcloud|tf|video` (`|` matches either).",
      `\`has:movement\` means its GPS fixes spread over ${MOVING_METERS} m (rows give the spread); without GPS, search_recordings over a velocity or odometry path tells how fast it moved.`,
      "Rows start with an id (r12) to pass to search_recordings and open_source.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search terms; empty lists all" },
        sort: {
          type: "string",
          enum: ["name", "start", "duration", "size", "messages", "topics"],
          description: "Default start (newest first)",
        },
        ascending: { type: "boolean", description: "Default false" },
        limit: { type: "number", description: `Rows to return, default ${DEFAULT_LIMIT}` },
        with_topics: {
          type: "boolean",
          description: "Also list each row's topics and schemas, to write message paths",
        },
      },
      additionalProperties: false,
    },
    run: async (input, signal) => {
      await loadLiveRecordings(signal);
      const all = entries();
      const query = optionalString(input, "query") ?? "";
      const matched = match(all, query).map((entry) => ({ ...entry.recording, id: entry.id }));
      const sort: CatalogSort = {
        key: (optionalString(input, "sort") as SortKey | undefined) ?? "start",
        desc: input.ascending !== true,
      };
      const limit = Math.min(MAX_LIMIT, Math.max(1, numberArg(input, "limit") ?? DEFAULT_LIMIT));
      const byId = new Map(all.map((entry) => [entry.id, entry]));
      const rows = sortRecordings(matched, sort)
        .slice(0, limit)
        .map((r) =>
          describeEntry(byId.get(r.id)!, {
            timeZone: deps.getTimeZone(),
            withTopics: input.with_topics === true,
          }),
        );
      return capText(
        [
          catalogStatus(catalogs(), deps.getRecents().length),
          `${matched.length} of ${all.length} recordings match${matched.length > rows.length ? `, ${rows.length} shown` : ""}.`,
          ...rows,
        ].join("\n"),
        "narrow the query or lower the limit",
      );
    },
  };

  const search: AgentTool = {
    name: "search_recordings",
    description: [
      "Look inside many recordings without opening them: run your own JavaScript over message path values of each file and get one result per file.",
      "For questions the summaries can't answer, e.g. which recording drives fastest, has a dropout, or reaches some value.",
      "Narrow the files with find_recordings first (ids or a query). It reads MCAP files in a catalog, recent local MCAP files and recent https MCAP URLs; a file without an index (no summary) is read in full first to build one, which is slower (a remote one only in mode full).",
      "mode `sample` (default) reads a few short stretches spread over each file: seconds per file, good for levels and ranking (speeds, rates, ranges), but it misses rare one-off events.",
      "mode `full` reads every message of the paths' topics: exact, but slow on big files; use it on the few best candidates, or for rare events.",
      "`code` defines `function process(value, path, t)` (t: seconds since the recording's start) and `function finish()`, whose JSON result is the file's result; keep it short, one line of numbers.",
      "Values of all paths come in time order. In sample mode t jumps between stretches: never integrate or difference across a jump (e.g. check t - lastT < 1).",
      "Each file gets fresh top-level state. The code runs sandboxed, 60 s per file at most.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        ids: {
          type: "array",
          items: { type: "string" },
          description: "Recording ids from find_recordings",
        },
        query: { type: "string", description: "Or a find_recordings query selecting the files" },
        paths: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          description: "Message paths to read, e.g. /odom.twist.twist.linear.x",
        },
        code: { type: "string", description: "Source defining process() and finish()" },
        mode: { type: "string", enum: ["sample", "full"], description: "Default sample" },
      },
      required: ["paths", "code"],
      additionalProperties: false,
    },
    run: async (input, signal) => {
      await loadLiveRecordings(signal);
      const all = entries();
      const wanted = input.ids == undefined ? [] : stringList(input, "ids");
      const query = optionalString(input, "query");
      const sample = input.mode !== "full";
      let targets: Entry[];
      if (wanted.length > 0) {
        const byId = new Map(all.map((entry) => [entry.id, entry]));
        const unknown = wanted.filter((id) => !byId.has(id));
        if (unknown.length > 0) {
          throw new Error(`Unknown ids: ${unknown.join(", ")}. Use ids from find_recordings.`);
        }
        targets = wanted.map((id) => byId.get(id)!);
      } else if (query != undefined) {
        targets = match(all, query);
      } else {
        throw new Error("Give ids or a query");
      }
      const max = sample ? MAX_SAMPLE_FILES : MAX_FULL_FILES;
      if (targets.length > max) {
        throw new Error(
          `${targets.length} files is too many for mode ${sample ? "sample" : "full"} (at most ${max}): narrow them first${sample ? "" : ", e.g. rank with mode sample"}.`,
        );
      }
      if (targets.length === 0) {
        return "No recording matches.";
      }
      const paths = stringList(input, "paths").map((text) => ({
        text,
        parsed: parseToolPath(text),
      }));
      const source = stringArg(input, "code");
      const code = await transpileAnalysis(source, signal);
      const decompressHandlers = await loadDecompressHandlers();
      const lines: string[] = [];
      let read = 0;
      let failed = 0;
      let lastReport = 0;
      const report = (index: number, name: string, fraction: number) => {
        const now = Date.now();
        if (now - lastReport < PROGRESS_INTERVAL_MS) {
          return;
        }
        lastReport = now;
        deps.setProgress({
          tool: "search_recordings",
          fraction: (index + Math.min(1, Math.max(0, fraction))) / targets.length,
          text: `${name} · ${index + 1} of ${targets.length} files`,
        });
      };
      try {
        for (const [index, entry] of targets.entries()) {
          signal.throwIfAborted();
          // Each file shows at once, however soon after the last update.
          lastReport = 0;
          report(index, entry.recording.name, 0);
          // One deadline per file, from before it opens: a slow URL counts too.
          const deadline = AbortSignal.any([signal, AbortSignal.timeout(ANALYSIS_TIMEOUT_MS)]);
          let close: (() => void) | undefined;
          try {
            const opened = await openReadable(entry, deadline, (cleanup) => {
              close = cleanup;
            });
            if (typeof opened === "string") {
              throw new Error(opened);
            }
            const key =
              opened.revision == undefined
                ? undefined
                : [
                    entry.id,
                    opened.revision,
                    String(sample),
                    ...paths.map((p) => p.text),
                    source,
                  ].join("\u0000");
            const cached = key == undefined ? undefined : cache.get(key);
            if (cached != undefined) {
              lines.push(`${entry.id} ${entry.recording.name}: ${cached}`);
              continue;
            }
            const { reader, note } = await abortable(
              // Sampling many files must not download each remote one in full
              openIndexedReader(opened.readable, decompressHandlers, deadline, {
                rebuild: !sample || opened.remote !== true,
              }),
              deadline,
            );
            const outcome = await analyzeReader({
              reader,
              paths,
              code,
              sample,
              startSec: entry.recording.start ? toSec(entry.recording.start) : undefined,
              signal: deadline,
              onFraction: (fraction) => {
                report(index, entry.recording.name, fraction);
              },
            });
            read += outcome.read;
            const result = `${
              outcome.result.length > MAX_RESULT_CHARS_PER_FILE
                ? `${outcome.result.slice(0, MAX_RESULT_CHARS_PER_FILE)}…(cut: return less from finish())`
                : outcome.result
            }${note}`;
            if (key != undefined) {
              if (cache.size >= MAX_CACHED_RESULTS) {
                cache.delete(cache.keys().next().value!);
              }
              cache.set(key, result);
            }
            lines.push(`${entry.id} ${entry.recording.name}: ${result}`);
          } catch (error) {
            if (signal.aborted) {
              throw error;
            }
            failed++;
            // A file's own values can fail the code where others don't: each file says its own.
            const message = deadline.aborted
              ? `it took longer than ${ANALYSIS_TIMEOUT_MS / 1000} s`
              : error instanceof Error
                ? error.message
                : String(error);
            lines.push(`${entry.id} ${entry.recording.name}: skipped, ${message}`);
          } finally {
            close?.();
          }
        }
      } finally {
        deps.setProgress(undefined);
      }
      return capText(
        [
          `${targets.length} files (${sample ? "sampled" : "read in full"}), ${read} messages read${failed > 0 ? `, ${failed} skipped` : ""}:`,
          ...lines,
        ].join("\n"),
        "return a shorter result from finish()",
      );
    },
  };

  /**
   * Resolves once a new source is open, or with why it isn't. Polls: each source gets a new
   * pipeline store, so a subscription to the current one would never see it.
   */
  async function waitForSource(
    previousId: string | undefined,
    request: { superseded: () => boolean; started: () => boolean },
    signal: AbortSignal,
  ): Promise<string> {
    return await new Promise<string>((resolve) => {
      const finish = (text: string) => {
        clearTimeout(timer);
        clearInterval(poll);
        signal.removeEventListener("abort", onAbort);
        resolve(text);
      };
      const onAbort = () => {
        finish("Stopped while opening.");
      };
      const timer = setTimeout(() => {
        finish(
          `Not open after ${OPEN_TIMEOUT_MS / 1000} s. A local file may need the user to click it on the start page to grant access again.`,
        );
      }, OPEN_TIMEOUT_MS);
      const check = (state: MessagePipelineContext) => {
        const { playerId, presence, name, alerts, activeData } = state.playerState;
        if (request.superseded()) {
          finish(supersededText(name));
        } else if (!request.started() || playerId === previousId) {
          return;
        } else if (presence === PlayerPresence.ERROR) {
          finish(
            `It failed to open: ${alerts?.map((a) => a.message).join("; ") ?? "unknown error"}`,
          );
        } else if (presence === PlayerPresence.PRESENT && activeData) {
          const length = toSec(activeData.endTime) - toSec(activeData.startTime);
          const others = alerts?.filter((a) => a.indexing !== true) ?? [];
          const issues =
            others.length > 0 ? ` Alerts: ${others.map((a) => a.message).join("; ")}` : "";
          const indexing = indexingNote(alerts);
          finish(
            `Opened ${name ?? "the source"}: ${formatDuration(length)}${indexing ? " so far" : ""}, ${state.sortedTopics.length} topics. The recording tools and layout tools now work on it.${indexing ? ` ${indexing}` : ""}${issues}`,
          );
        }
      };
      signal.addEventListener("abort", onAbort);
      const poll = setInterval(() => {
        check(deps.getPipeline());
      }, OPEN_POLL_MS);
      check(deps.getPipeline());
    });
  }

  function supersededText(name: string | undefined): string {
    return `Another source was opened or closed (by the user) while this one opened: what is open now${name != undefined ? `, "${name}",` : ""} may not be what you asked for. Check with the user before setting anything up.`;
  }

  const open: AgentTool = {
    name: "open_source",
    // Opening takes a while and leaves the layout alone: what the user edits meanwhile is theirs.
    keepsLayout: true,
    description:
      "Open a recording (an id from find_recordings) or a URL (ws://host:8765, a recording's https:// URL, …) as the data source, replacing the one open now. Waits until it is open. This chat goes on with it, so you can then look at its data and set up panels.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Recording id from find_recordings" },
        url: { type: "string", description: "Or a URL to connect to or open" },
      },
      additionalProperties: false,
    },
    // Asks only when it would replace a source the user has open.
    confirm: (input) => {
      const { presence, name } = deps.getPipeline().playerState;
      if (presence === PlayerPresence.NOT_PRESENT) {
        return undefined;
      }
      const id = optionalString(input, "id");
      const target =
        id != undefined
          ? (entries().find((entry) => entry.id === id)?.recording.name ?? id)
          : (optionalString(input, "url") ?? "another source");
      return { summary: `Open ${target}, replacing ${name ?? "the open source"}` };
    },
    run: async (input, signal) => {
      const id = optionalString(input, "id");
      const url = optionalString(input, "url");
      signal.throwIfAborted();
      const previousId = deps.getPipeline().playerState.playerId;
      // `canSelect`, asked right before the switch: false once stopped or the user chose another.
      let start: (canSelect: () => boolean) => void | Promise<void>;
      let expected: string;
      // Reading a local file again may need the user's OK, which only a click can give.
      let canRead = async () => true;
      if (id != undefined) {
        const entry = entries().find((candidate) => candidate.id === id);
        if (!entry) {
          throw new Error(`Unknown id ${id}. Use ids from find_recordings.`);
        }
        const { catalog, recent, recording } = entry;
        expected = recording.name;
        if (catalog) {
          start = async (canSelect) => {
            await catalog.open(recording, { canSelect });
          };
          canRead = async () => (await catalog.canRead?.(recording)) ?? true;
        } else if (recent) {
          start = (canSelect) => {
            if (canSelect()) {
              deps.selectRecent(recent.id);
            }
          };
          const { handles } = recent;
          canRead = async () => handles == undefined || (await canReadHandles(handles));
        } else {
          throw new Error(`${id} can't be opened`);
        }
      } else if (url != undefined) {
        const detected = detectConnection(url.trim());
        if (!detected) {
          throw new Error(`Not a URL the app can open: ${url}`);
        }
        expected = detected.url;
        start = (canSelect) => {
          if (canSelect()) {
            deps.selectSource(detected.sourceId, {
              type: "connection",
              params: { url: detected.url },
            });
          }
        };
      } else {
        throw new Error("Give an id or a url");
      }
      // Every selection from here on that isn't ours is the user's, and wins over this request.
      const selectionsBefore = deps.getSelectionCount?.();
      let ours = 0;
      const superseded = () =>
        selectionsBefore != undefined &&
        (deps.getSelectionCount?.() ?? 0) - selectionsBefore > ours;
      const readable = await canRead();
      signal.throwIfAborted();
      if (superseded()) {
        return supersededText(deps.getPipeline().playerState.name);
      }
      if (!readable) {
        deps.offerReopen(expected, () => void start(() => true));
        return `Not opened: the browser needs the user's OK to read ${expected} again, which takes a click. A "Reopen" button is showing: tell the user to click it, and the recording opens.`;
      }
      // Once the wait ends (superseded, timed out, stopped), a pending file read selects nothing.
      const cancel = new AbortController();
      const stop = AbortSignal.any([signal, cancel.signal]);
      deps.setOpening({ opening: true });
      try {
        const waiting = waitForSource(previousId, { superseded, started: () => ours > 0 }, stop);
        void waiting.then(() => {
          cancel.abort();
        });
        const started = Promise.resolve(
          start(() => {
            if (stop.aborted || superseded()) {
              return false;
            }
            ours = 1;
            return true;
          }),
        );
        // Don't wait for a file read the user's own selection made moot.
        return await Promise.race([waiting, started.then(async () => await waiting)]);
      } finally {
        cancel.abort();
        deps.setOpening({ opening: false });
      }
    },
  };

  return [find, search, open];
}
