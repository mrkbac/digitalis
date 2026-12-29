// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";

import Log from "@digitalis/log";
import { RecordingFileInfo } from "@digitalis/suite-base/players/types";
import { createKeyValueStore } from "@digitalis/suite-base/util/idbKeyValueStore";

import { TopicInspection } from "./inspection";

const log = Log.getLogger(__filename);

/** Recordings whose scans are kept; past this the least recently saved are dropped */
export const MAX_SCANS = 50;
/** Topics kept over all recordings (about 1 KB each), so storage stays bounded */
export const MAX_TOPICS = 20_000;
export const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const INDEX_KEY = "index";

export type StoredScan = { savedAt: number; inspections: Map<string, TopicInspection> };
/** What eviction needs, kept apart from the entries so it reads no inspections */
type ScanIndex = Record<string, { savedAt: number; topics: number }>;

const store = createKeyValueStore("source-info-scans", "scans");

/**
 * The key of the scans of these files, or undefined when any of them may still change (live,
 * being written or indexed) or the source has no files. The same files in any order match.
 * Compared files also key on their aligned time range: every scanned time (first and last
 * message, gaps, buckets) moves with the compare offset, so another alignment is another scan.
 * So is another choice of the topics read from each file.
 */
export function scanCacheKey(
  files:
    | readonly Pick<
        RecordingFileInfo,
        "identity" | "topicPrefix" | "start" | "end" | "hiddenTopics" | "appliesFromStart"
      >[]
    | undefined,
): string | undefined {
  if (!files || files.length === 0 || files.some((file) => file.identity == undefined)) {
    return undefined;
  }
  const time = (stamp: Time | undefined) => (stamp ? `${stamp.sec}.${stamp.nsec}` : "");
  return JSON.stringify(
    files
      .map((file) =>
        // The prefix decides the topic names when recordings are compared. Uncompared files keep
        // the key they had before alignment was part of it, so their stored scans stay valid.
        file.topicPrefix == undefined
          ? [
              file.identity,
              "",
              ...(file.appliesFromStart === true ? ["from start"] : []),
              ...(file.hiddenTopics && file.hiddenTopics.length > 0
                ? [[...file.hiddenTopics].sort()]
                : []),
            ]
          : [file.identity, file.topicPrefix, time(file.start), time(file.end)],
      )
      .sort(),
  );
}

/** Stored scan results for `key`, or undefined (also when storage is unavailable) */
export async function loadScan(key: string, now = Date.now()): Promise<StoredScan | undefined> {
  try {
    const scan = await store.get<StoredScan>(key);
    return scan && now - scan.savedAt < MAX_AGE_MS ? scan : undefined;
  } catch (error) {
    // Never log the key: it holds file names and URLs
    log.debug("Stored scans unavailable", error);
    return undefined;
  }
}

/** Adds `inspections` to the stored scans of `key`, replacing the topics scanned again */
export async function saveScan(
  key: string,
  inspections: ReadonlyMap<string, TopicInspection>,
  now = Date.now(),
): Promise<void> {
  if (inspections.size === 0) {
    return;
  }
  try {
    const scans = await store.readwrite();
    const previous = (await scans.get(key)) as StoredScan | undefined;
    const merged = new Map(previous?.inspections);
    for (const [topic, inspection] of inspections) {
      // Source Info scans without delays; keep those Topic Health measured on the same recording
      const delays = inspection.delays ?? merged.get(topic)?.delays;
      merged.set(topic, delays ? { ...inspection, delays } : inspection);
    }
    const index = ((await scans.get(INDEX_KEY)) as ScanIndex | undefined) ?? {};
    index[key] = { savedAt: now, topics: merged.size };
    await scans.put({ savedAt: now, inspections: merged } satisfies StoredScan, key);
    let topics = 0;
    const newestFirst = Object.entries(index).sort(([, a], [, b]) => b.savedAt - a.savedAt);
    // Awaiting only this transaction's own requests keeps it open
    for (const [position, [stored, { savedAt, topics: count }]] of newestFirst.entries()) {
      topics += count;
      // The newest scan stays even past the topic limit: it is the one just made
      const keep =
        position === 0 ||
        (position < MAX_SCANS && topics <= MAX_TOPICS && now - savedAt < MAX_AGE_MS);
      if (!keep) {
        delete index[stored];
        await scans.delete(stored);
      }
    }
    await scans.put(index, INDEX_KEY);
  } catch (error) {
    log.debug("Not storing scan", error);
  }
}
