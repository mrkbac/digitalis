// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { fromDate } from "@foxglove/rostime";
import * as _ from "lodash-es";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { finishedLiveRecordingFile } from "@digitalis/suite-base/players/liveHistory/finishLiveRecording";
import {
  chooseRecordingFolder,
  listLiveRecordings,
  LiveRecording,
  moveLiveRecordingsToFolder,
  parseLiveRecordingName,
  supportsRecordingFolder,
} from "@digitalis/suite-base/players/liveHistory/liveRecordings";

import { AgentCatalog, LIVE_CATALOG_KEY } from "./agentCatalogs";
import { FolderFile, indexFiles, loadPreview } from "./indexFolder";
import { CatalogBackend, CatalogRecording } from "./types";

/** What the agent is told about live recordings: they are what was saved, not all that was seen. */
const LIVE_CATALOG_NOTE =
  "Live sessions this browser saved to disk. Not every session is here, and a recording can miss data: recording may have been off, the oldest recordings are deleted to stay within the disk budget, a session still being recorded can't be read until it ends, and messages the connection dropped were never saved.";

export type LiveCatalog = CatalogBackend & {
  pickFolder: () => Promise<void>;
  /** Recordings being written right now; they can't be read until the session ends. */
  active: LiveRecording[];
  /** Bytes of finished recordings in browser storage, from the listing (no indexing needed). */
  browserBytes: number;
  /** The finished recording behind a catalog entry, for download and delete. */
  recordingOf: (recording: CatalogRecording) => LiveRecording | undefined;
};

/**
 * A recording's catalog path, unique per copy: a recording can be both in browser storage and in
 * the user's folder (e.g. after a move that failed halfway), and actions must hit the right one.
 */
const pathOf = (rec: LiveRecording) => `${rec.location}/${rec.name}`;

const fileOfRecording = (rec: LiveRecording): FolderFile => ({
  path: pathOf(rec),
  getFile: async () => await finishedLiveRecordingFile(rec),
});

/** The machine is the title, or the alert of a clip; the file name stays below it as the path. */
function asLive(recording: CatalogRecording): CatalogRecording {
  const { machine, start, clip } = parseLiveRecordingName(recording.name);
  const recordedAt = start && fromDate(start);
  const title = clip == undefined ? machine : `Clip: ${clip}`;
  return { ...recording, name: title ?? recording.name, machine, recordedAt };
}

/**
 * Finished live recordings for the agent, indexed when it asks (summaries come from the cache), so
 * nothing runs for users who never ask it. Undefined when there are none.
 */
export async function loadLiveAgentCatalog(
  name: string,
  openFile: (file: File) => void,
  signal: AbortSignal,
): Promise<AgentCatalog | undefined> {
  const finished = (await listLiveRecordings()).filter((rec) => !rec.active);
  if (finished.length === 0) {
    return undefined;
  }
  const byPath = new Map(finished.map((rec) => [pathOf(rec), rec]));
  const recOf = (recording: CatalogRecording) =>
    recording.source.type === "local-file" ? byPath.get(recording.source.path) : undefined;
  return {
    key: LIVE_CATALOG_KEY,
    name,
    note: LIVE_CATALOG_NOTE,
    recordings: await indexFiles(finished.map(fileOfRecording), {
      isCancelled: () => signal.aborted,
    }).then((indexed) => {
      // Stopped between files: the result has gaps, so it must not replace the last listing.
      signal.throwIfAborted();
      return indexed.map(asLive);
    }),
    indexing: false,
    getFile: async (recording) => await recOf(recording)?.file(),
    open: async (recording, options) => {
      const blob = await recOf(recording)?.file();
      if (blob && options?.canSelect?.() !== false) {
        openFile(blob);
      }
    },
  };
}

/** How often an open list checks whether recordings changed. */
const POLL_MS = 5000;

/** What identifies a listing: each copy, whether it is being written, its size and mtime. */
const listingSignature = (recordings: readonly LiveRecording[]): string =>
  recordings
    .map(
      (rec) => `${pathOf(rec)}|${rec.active ? "active" : `${rec.sizeBytes}|${rec.lastModified}`}`,
    )
    .sort()
    .join("\n");

/**
 * Live recordings as a catalog: indexed like a folder of recordings (topics, duration, thumbnails,
 * GPS tracks), titled by the machine they came from.
 */
export function useLiveCatalog(name: string): LiveCatalog {
  const { selectSource } = usePlayerSelection();
  const [live, setLive] = useState<LiveRecording[]>([]);
  const [recordings, setRecordings] = useState<CatalogRecording[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [error, setError] = useState<string>();
  const scanIdRef = useRef(0);

  const scan = useCallback(async ({ retryErrors = false }: { retryErrors?: boolean } = {}) => {
    const scanId = ++scanIdRef.current;
    const isStale = () => scanId !== scanIdRef.current;
    setError(undefined);
    try {
      const listed = await listLiveRecordings();
      if (isStale()) {
        return;
      }
      setLive(listed);
      const finished = listed.filter((rec) => !rec.active);
      const files = finished.map(fileOfRecording);
      setProgress({ done: 0, total: files.length });
      const ready: CatalogRecording[] = [];
      const flush = _.throttle(() => {
        if (!isStale()) {
          setRecordings([...ready]);
          setProgress({ done: ready.length, total: files.length });
        }
      }, 250);
      const results = await indexFiles(files, {
        retryErrors,
        isCancelled: isStale,
        onRecording: (recording) => {
          ready.push(asLive(recording));
          flush();
        },
      });
      flush.cancel();
      if (!isStale()) {
        setRecordings(results.map(asLive));
        setProgress(undefined);
      }
    } catch (err: unknown) {
      if (!isStale()) {
        setError(String(err));
        setProgress(undefined);
      }
    }
  }, []);

  useEffect(() => {
    void scan();
  }, [scan]);

  // While the list is open, look every few seconds whether recordings started, finished or went
  // away (also in other tabs), and rescan then. Only the cheap listing runs until something
  // changes; summaries of unchanged files come from the cache.
  const signature = listingSignature(live);
  useEffect(() => {
    const timer = setInterval(() => {
      void listLiveRecordings()
        .then((listed) => {
          if (listingSignature(listed) !== signature) {
            void scan();
          }
        })
        .catch(() => {});
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [signature, scan]);

  const recordingOf = useCallback(
    (recording: CatalogRecording) => {
      const { source } = recording;
      return source.type === "local-file"
        ? live.find((rec) => !rec.active && pathOf(rec) === source.path)
        : undefined;
    },
    [live],
  );

  const fileOf = useCallback(
    (recording: CatalogRecording): FolderFile | undefined => {
      const rec = recordingOf(recording);
      return rec && fileOfRecording(rec);
    },
    [recordingOf],
  );

  return useMemo(
    (): LiveCatalog => ({
      id: LIVE_CATALOG_KEY,
      name,
      recordings,
      progress,
      error,
      active: live.filter((rec) => rec.active),
      browserBytes: live.reduce(
        (sum, rec) => sum + (rec.location === "browser" ? rec.sizeBytes : 0),
        0,
      ),
      recordingOf,
      // "Change folder" picks where finished recordings are moved to.
      pickFolder: async () => {
        // Browsers without a directory picker keep recordings in browser storage.
        if (!supportsRecordingFolder()) {
          return;
        }
        await chooseRecordingFolder();
        await moveLiveRecordingsToFolder();
        await scan();
      },
      reopenLastFolder: async () => {},
      rescan: async () => {
        await scan({ retryErrors: true });
      },
      open: async (recording, options) => {
        const file = fileOf(recording);
        if (file) {
          const blob = await file.getFile();
          // Asked after the read: a source the user opened meanwhile wins.
          if (options?.canSelect?.() !== false) {
            void selectSource("mcap-local-file", { type: "file", files: [blob] });
          }
        }
      },
      loadPreview: async (recording, topic) => {
        const file = fileOf(recording);
        if (!file) {
          throw new Error("This recording is no longer available");
        }
        return await loadPreview(file, topic);
      },
      dropFolder: () => false,
      accessDenied: false,
      pickerClosed: false,
      pickFolderWithInput: () => {},
    }),
    [name, recordings, progress, error, live, recordingOf, fileOf, scan, selectSource],
  );
}
