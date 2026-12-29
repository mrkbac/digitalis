// SPDX-License-Identifier: MPL-2.0

import "fake-indexeddb/auto";
import { fromNanoSec } from "@foxglove/rostime";

import { IteratorResult } from "@digitalis/suite-base/players/IterablePlayer/IIterableSource";

import { inspectSourceTopics, TopicInspection } from "./inspection";
import { loadScan, MAX_AGE_MS, MAX_SCANS, saveScan, scanCacheKey } from "./scanCache";

async function* messages(): AsyncIterableIterator<IteratorResult> {
  for (const time of [1n, 2n, 3n]) {
    yield {
      type: "message-event",
      msgEvent: {
        topic: "/a",
        receiveTime: fromNanoSec(time * 1_000_000_000n),
        message: {},
        sizeInBytes: 10,
        schemaName: "",
      },
    };
  }
}

async function inspect(
  cacheKey: string | undefined,
  { reuseCached = true, withDelay = false } = {},
) {
  const getInspectionIterator = vi.fn(() => messages());
  const results = new Map<string, TopicInspection>();
  await inspectSourceTopics({
    pipeline: { getBatchIterator: () => undefined, getInspectionIterator },
    topics: [{ name: "/a", schemaName: undefined }],
    names: ["/a"],
    start: fromNanoSec(0n),
    end: fromNanoSec(4_000_000_000n),
    signal: new AbortController().signal,
    onProgress: () => {},
    onResult: (found) => {
      for (const [name, inspection] of found) {
        results.set(name, inspection);
      }
    },
    cacheKey,
    reuseCached,
    withDelay,
  });
  return { scanned: getInspectionIterator.mock.calls.length > 0, inspection: results.get("/a") };
}

// The scan stores without waiting; reading it back queues behind that write
const settle = async () => await new Promise((resolve) => setTimeout(resolve, 10));

describe("scanCacheKey", () => {
  it("matches the same files in any order and needs every file's identity", () => {
    const a = { identity: "file a.mcap 1 100" };
    const b = { identity: "file b.mcap 1 200" };
    expect(scanCacheKey([a, b])).toBe(scanCacheKey([b, a]));
    expect(scanCacheKey([a, b])).not.toBe(scanCacheKey([a]));
    expect(scanCacheKey([a, { identity: undefined }])).toBeUndefined();
    expect(scanCacheKey([])).toBeUndefined();
    expect(scanCacheKey([{ ...a, topicPrefix: "/x" }])).not.toBe(scanCacheKey([a]));
  });

  it("changes with the topics read from each file and a file moved to the start", () => {
    const a = { identity: "file a.mcap 1 100" };
    const b = { identity: "file b.mcap 1 200" };
    const keys = [
      [a, b],
      [{ ...a, hiddenTopics: ["/x"] }, b],
      [a, { ...b, hiddenTopics: ["/x"] }],
      [a, { ...b, appliesFromStart: true }],
    ].map((files) => scanCacheKey(files));
    expect(new Set(keys).size).toBe(keys.length);
    // Nothing hidden: the key from before topics could be hidden, so stored scans stay valid
    expect(scanCacheKey([{ ...a, hiddenTopics: [] }, b])).toBe(keys[0]);
  });

  it("changes when a compared file's offset moves its aligned time range", () => {
    const side = (startSec: number) => ({
      identity: "file b.mcap 1 200",
      topicPrefix: "/b",
      start: { sec: startSec, nsec: 0 },
      end: { sec: startSec + 60, nsec: 0 },
    });
    expect(scanCacheKey([side(100)])).toBe(scanCacheKey([side(100)]));
    expect(scanCacheKey([side(130)])).not.toBe(scanCacheKey([side(100)]));
    // Uncompared files key on identity only, as before, so stored scans stay valid
    const file = { identity: "file a.mcap 1 100" };
    expect(scanCacheKey([{ ...file, start: { sec: 5, nsec: 0 } }])).toBe(
      JSON.stringify([[file.identity, ""]]),
    );
  });
});

describe("inspectSourceTopics with a cache key", () => {
  it("reuses a stored scan of the same recording and ignores it for a changed file", async () => {
    const key = (lastModified: number, size: number) =>
      scanCacheKey([{ identity: `file example.mcap ${lastModified} ${size}` }]);

    const first = await inspect(key(1, 100));
    expect(first.scanned).toBe(true);
    await settle();

    const again = await inspect(key(1, 100));
    expect(again.scanned).toBe(false);
    expect(again.inspection).toEqual(first.inspection);

    expect((await inspect(key(2, 100))).scanned).toBe(true);
    expect((await inspect(key(1, 101))).scanned).toBe(true);
    // Scan again on request, even with a stored scan
    expect((await inspect(key(1, 100), { reuseCached: false })).scanned).toBe(true);
    expect((await inspect(undefined)).scanned).toBe(true);
  });
});

describe("saveScan", () => {
  const inspection = (count: number): TopicInspection => ({
    count,
    bytes: 0,
    estimatedBytes: false,
    buckets: [],
    largestIntervals: [{ start: fromNanoSec(1n), nanoseconds: 5n }],
  });

  it("merges topics into the recording's entry", async () => {
    await saveScan("merge", new Map([["/a", inspection(1)]]), 1000);
    await saveScan("merge", new Map([["/b", inspection(2)]]), 2000);
    const stored = await loadScan("merge", 2000);
    expect(stored?.savedAt).toBe(2000);
    expect([...stored!.inspections.keys()]).toEqual(["/a", "/b"]);
    expect(stored?.inspections.get("/a")?.largestIntervals[0]?.nanoseconds).toBe(5n);
  });

  it("drops the least recently saved scans past the limit, and old ones", async () => {
    const now = Date.now();
    for (let index = 0; index <= MAX_SCANS; index++) {
      await saveScan(`evict ${index}`, new Map([["/a", inspection(index)]]), now + index);
    }
    expect(await loadScan("evict 0", now)).toBeUndefined();
    expect(await loadScan("evict 1", now)).toBeDefined();
    expect(await loadScan(`evict ${MAX_SCANS}`, now)).toBeDefined();
    expect(await loadScan("evict 1", now + MAX_AGE_MS + 1)).toBeUndefined();
  });
});

describe("scans with delays", () => {
  it("scans again when the stored scan did not read the stamps", async () => {
    const key = "delay";
    const plain = (await inspect(undefined)).inspection!;
    await saveScan(key, new Map([["/a", { ...plain, delays: undefined }]]));
    expect((await inspect(key)).scanned).toBe(false);
    expect((await inspect(key, { withDelay: true })).scanned).toBe(true);
    await settle();
    expect((await inspect(key, { withDelay: true })).scanned).toBe(false);
  });

  it("keeps stored delays when a scan without them is saved", async () => {
    const key = "keep delay";
    const { inspection } = await inspect(key, { withDelay: true });
    await settle();
    await saveScan(key, new Map([["/a", { ...inspection!, delays: undefined }]]));
    expect((await loadScan(key))?.inspections.get("/a")?.delays).toEqual(inspection!.delays);
    expect(inspection!.delays).toBeDefined();
  });
});
