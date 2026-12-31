// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";

import type { PreviewFrame } from "./preview";

/**
 * Slow enough to follow, fast enough to see motion. With a frame per 2 s of recording (see
 * sampleRecording) clips play at 12x real time.
 */
export const PREVIEW_FPS = 6;

/**
 * How to open a catalog entry. A local folder scan produces "local-file" entries; a catalog URL
 * produces the remote types.
 */
export type CatalogSource =
  | { type: "local-file"; path: string }
  /** `urls` are all files of a recording in several parts; `url` is the first one. */
  | { type: "remote-file"; url: string; urls?: string[] }
  | { type: "foxglove-websocket"; url: string };

export type CatalogTopic = {
  name: string;
  schema: string;
  messages?: number;
};

/** What reading an MCAP summary yields; cached per file. */
export type CatalogTrack = {
  topic: string;
  /** [longitude, latitude] pairs (GeoJSON order), sampled over the recording. */
  points: [number, number][];
};

export type CatalogEvent = {
  name: string;
  start: Time;
  end?: Time;
};

export type CatalogSummary = {
  events?: CatalogEvent[];
  eventsTruncated?: boolean;
  eventsError?: boolean;
  /** Message time bounds, ignoring outlier stamps (e.g. 1970 or far future) when possible. */
  start?: Time;
  end?: Time;
  messages?: number;
  topics?: CatalogTopic[];
  /** Image URL (also `data:`) of a frame from the recording. */
  thumbnail?: string;
  /** Image topics with a cached preview clip, the first one being the thumbnail's. */
  previewTopics?: string[];
  /** One per GPS topic. */
  tracks?: CatalogTrack[];
  /** The file has no summary section, so nothing is known without a full scan. */
  noSummary?: boolean;
  /** Reading the summary failed. */
  error?: string;
};

export type CatalogRecording = CatalogSummary & {
  /** Stable and unique within the catalog. */
  id: string;
  name: string;
  source: CatalogSource;
  /** Where this recording's preview clips are cached locally. */
  previewKey?: string;
  size?: number;
  /** The machine a live recording came from ("robot.local:8765"). */
  machine?: string;
  /** When a live recording was made; its messages may have other times (e.g. sim time). */
  recordedAt?: Time;
  dataset?: string;
  session?: string;
  episode?: string;
  /** Credits or a short description, e.g. a dataset's attribution and license. */
  description?: string;
  /** Layout to apply when the recording opens. */
  layoutUrl?: string;
  /** Preview clips listed by a catalog URL, per image topic (in `previewTopics` order). */
  previews?: Record<string, () => PreviewFrame[]>;
  /**
   * The recording with everything the list of a large catalog leaves out, such as preview clips
   * and message counts per topic. Loaded once; undefined when the list has it all.
   */
  loadDetails?: () => Promise<CatalogRecording>;
};

/** A moment that a search found. */
export type CatalogMoment = {
  recordingId: string;
  topic: string;
  time: Time;
  /** The URL of what the camera saw. */
  image?: string;
};

export type CatalogMoments = {
  /** The best match first. */
  moments: CatalogMoment[];
  /** How many of the catalog's recordings the search covers so far. */
  searched?: number;
  total?: number;
};

export type CatalogOpenOptions = {
  /** Asked right before the switch (after e.g. a file read): false switches nothing. */
  canSelect?: () => boolean;
  /** Where to start in the recording. */
  time?: Time;
};

export type CatalogBackend = {
  /** Display name of the catalog, once available. */
  name?: string;
  /** The folder picked last time, which may need a click to grant access again. */
  lastFolder?: FileSystemDirectoryHandle;
  recordings: CatalogRecording[];
  progress?: { done: number; total: number };
  error?: string;
  /** Undefined for a catalog that is not a folder, e.g. one from a URL. */
  pickFolder?: () => Promise<void>;
  reopenLastFolder?: () => Promise<void>;
  /** Look for new files and retry failed ones; undefined while no folder is open. */
  rescan?: () => Promise<void>;
  /**
   * Which catalog this is, for the agent to tell catalogs with one name apart: the saved folder
   * slot with its folder, or the catalog URL.
   */
  id?: string;
  open: (recording: CatalogRecording, options?: CatalogOpenOptions) => Promise<void>;
  /**
   * Find moments by what the cameras show, in the recordings with these ids or else in all;
   * undefined where the catalog can't.
   */
  searchMoments?: (
    text: string,
    signal: AbortSignal,
    recordingIds?: readonly string[],
  ) => Promise<CatalogMoments>;
  /** A recording's file, for catalogs of local files; lets the agent read it without opening it. */
  getFile?: (recording: CatalogRecording) => Promise<Blob | undefined>;
  /** False when opening the recording needs a click to read it again (an expired permission). */
  canRead?: (recording: CatalogRecording) => Promise<boolean>;
  /** Preview frames of one of a recording's image topics. */
  loadPreview: (recording: CatalogRecording, topic: string) => Promise<PreviewFrame[]>;
  /**
   * Open a folder dropped from the file manager. Returns whether the drop held one, synchronously,
   * so the caller can stop the drop from also opening its files.
   */
  dropFolder?: (dataTransfer: DataTransfer) => boolean;
  /** The browser refused to read the picked folder; `pickFolderWithInput` may still work. */
  accessDenied?: boolean;
  /**
   * The folder picker closed without a folder. Usually a cancel, but embedded browsers also abort
   * it themselves, even after a folder was picked, so the upload picker is offered too.
   */
  pickerClosed?: boolean;
  /** Pick a folder with the classic upload dialog, which works where folder handles don't. */
  pickFolderWithInput?: () => void;
  /** More buttons for a recording in its details, next to Open. */
  recordingActions?: (recording: CatalogRecording) => React.ReactNode;
};
