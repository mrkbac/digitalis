// SPDX-License-Identifier: MPL-2.0

import { isEmptyMcap } from "@digitalis/mcap-core";
import { createKeyValueStore } from "@digitalis/suite-base/util/idbKeyValueStore";

/** Folder in the origin private file system (browser storage) that holds live recordings. */
const LIVE_RECORDINGS_DIR = "live-recordings";

/**
 * Web lock held while a recording is written, so moving and evicting skip it. Shared while it is
 * only being finished (see finishLiveRecording), which doesn't make it active.
 */
export const liveRecordingLockName = (name: string): string => `lichtblick.live-recording:${name}`;

/** A connection URL without user info, query or fragment, which may carry credentials. */
export function liveSourceUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "";
  }
}

/** The machine a live connection goes to, from its URL: "robot.local:8765". */
export function liveMachine(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    // Never the raw text: it may carry credentials, e.g. a relative URL with a token.
    return "";
  }
}

/**
 * "live-2026-11-07T10-30-00-123-k3f9@robot.local_8765.mcap": sorts by start time, the random suffix
 * keeps two recordings started in the same millisecond (two tabs, a quick reconnect) apart, and the
 * machine is part of the name so it shows wherever the file ends up. With `clip`, what the clip of
 * an alert is called: "clip-2026-11-07T10-30-00-123-k3f9-Battery_low@robot.local_8765.mcap".
 */
export function liveRecordingName(
  now: Date,
  machine?: string,
  suffix = Math.random().toString(36).slice(2, 6),
  clip?: string,
): string {
  const time = now.toISOString().slice(0, 23).replace(/[:.]/g, "-");
  const safeMachine = machine?.replace(/[^A-Za-z0-9.-]/g, "_").slice(0, 64);
  const kind = clip == undefined ? "live" : "clip";
  const label = clip == undefined ? "" : `-${clipLabel(clip)}`;
  return `${kind}-${time}-${suffix}${label}${safeMachine ? `@${safeMachine}` : ""}.mcap`;
}

/** Letters and digits of any language, short enough for a file name even in several bytes each. */
function clipLabel(label: string): string {
  const words = label.match(/[\p{L}\p{M}\p{N}]+/gu) ?? ["Alert"];
  return Array.from(words.join("_")).slice(0, 30).join("");
}

const isClip = (name: string): boolean => name.startsWith("clip-");

/**
 * Start time and machine of a recording, and the label of an alert's clip, from its name; they are
 * missing for other names.
 */
export function parseLiveRecordingName(name: string): {
  start?: Date;
  machine?: string;
  clip?: string;
} {
  const match =
    /^(?:live|clip)-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?(?:-[a-z0-9]+(?:-([^@]+))?)?(?:@(.+))?\.mcap$/.exec(
      name,
    );
  if (!match) {
    return {};
  }
  const [, day, hours, minutes, seconds, millis = "000", label, machine] = match;
  return {
    start: new Date(`${day}T${hours}:${minutes}:${seconds}.${millis}Z`),
    // the port separator is the only character a host keeps that a file name can't
    machine: machine?.replace(/_(\d+)$/, ":$1"),
    ...(isClip(name) && { clip: label?.replaceAll("_", " ") }),
  };
}

export type LiveRecording = {
  name: string;
  sizeBytes: number;
  lastModified: number;
  /** "browser": origin private file system; "folder": the folder the user picked. */
  location: "browser" | "folder";
  /** Being written right now (by this or another tab). */
  active: boolean;
  file: () => Promise<File>;
  /** The file's handle, which recents keep to reopen it */
  handle: FileSystemFileHandle;
  remove: () => Promise<void>;
};

const folderStore = createKeyValueStore("lichtblick-live-recordings", "folder");
const FOLDER_KEY = "folder";
/** Web lock around changes of the picked folder, across tabs. */
const FOLDER_LOCK = "lichtblick.live-recording-folder";

/** Recording to disk needs the origin private file system and Web Locks. */
export function supportsLiveRecording(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "storage" in navigator &&
    "getDirectory" in navigator.storage &&
    "locks" in navigator
  );
}

export function supportsRecordingFolder(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

/** `name` of the error when the browser has file storage but doesn't let this window use it. */
export const STORAGE_UNAVAILABLE_ERROR = "StorageUnavailableError";

/**
 * Browser storage's folder of live recordings. Private windows of Safari and some others have the
 * API but refuse to open the storage, which only shows here.
 */
export async function browserDirectory(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory().catch((cause: unknown) => {
    // Matched by name: a worker's errors lose their class on the way to the page
    const error = new Error(`Browser storage can't be used in this window (${String(cause)})`, {
      cause,
    });
    error.name = STORAGE_UNAVAILABLE_ERROR;
    throw error;
  });
  return await root.getDirectoryHandle(LIVE_RECORDINGS_DIR, { create: true });
}

/** The folder recordings are moved to once finished, if the user picked one. */
export async function getRecordingFolder(): Promise<FileSystemDirectoryHandle | undefined> {
  return await folderStore.get<FileSystemDirectoryHandle>(FOLDER_KEY);
}

/** Must be called from a user gesture (it opens the folder picker). */
export async function chooseRecordingFolder(): Promise<FileSystemDirectoryHandle> {
  const folder = await window.showDirectoryPicker({ id: "lichtblick-live", mode: "readwrite" });
  await navigator.locks.request(FOLDER_LOCK, async () => {
    await folderStore.set(FOLDER_KEY, folder);
  });
  return folder;
}

/**
 * Stop using the picked folder. With `ifStill`, only if that is still the picked one: checked and
 * cleared as one step, so a folder picked meanwhile (e.g. in another tab) stays.
 */
export async function forgetRecordingFolder(ifStill?: FileSystemDirectoryHandle): Promise<void> {
  await navigator.locks.request(FOLDER_LOCK, async () => {
    const current = await getRecordingFolder();
    if (ifStill && !(current && (await current.isSameEntry(ifStill)))) {
      return;
    }
    await folderStore.set(FOLDER_KEY, undefined);
  });
}

/** The picked folder if it can be written without asking; permission prompts need a gesture. */
export async function writableRecordingFolder(): Promise<FileSystemDirectoryHandle | undefined> {
  const folder = await getRecordingFolder();
  if (!folder) {
    return undefined;
  }
  const permission = await folder.queryPermission({ mode: "readwrite" }).catch(() => "denied");
  return permission === "granted" ? folder : undefined;
}

/**
 * Lock names of the recordings being written or moved. Finishing one only takes a shared lock.
 */
async function exclusiveLocks(): Promise<ReadonlySet<string | undefined>> {
  const { held = [] } = await navigator.locks.query();
  return new Set(held.filter((lock) => lock.mode === "exclusive").map((lock) => lock.name));
}

async function listDirectory(
  directory: FileSystemDirectoryHandle,
  location: LiveRecording["location"],
): Promise<LiveRecording[]> {
  const files: [string, FileSystemFileHandle][] = [];
  for await (const [name, handle] of directory.entries()) {
    if (
      handle.kind === "file" &&
      (name.startsWith("live-") || isClip(name)) &&
      name.endsWith(".mcap")
    ) {
      files.push([name, handle]);
    }
  }
  // Only after the names: a recorder takes its lock before it creates the file. The other way
  // round, a recording started in between would look finished and empty, and be deleted below.
  const locks = location === "browser" ? await exclusiveLocks() : undefined;
  const recordings: LiveRecording[] = [];
  for (const [name, fileHandle] of files) {
    const active = locks?.has(liveRecordingLockName(name)) ?? false;
    let file: File | undefined;
    let isEmpty = false;
    // A file being written can't be opened for reading; its size isn't known until it's done.
    if (!active) {
      try {
        file = await fileHandle.getFile();
        isEmpty = await isEmptyMcap(file);
      } catch (error) {
        if (error instanceof DOMException && error.name === "NotFoundError") {
          continue; // moved or deleted since, e.g. by another tab
        }
        throw error;
      }
    }
    // Nothing to open in a recording without messages: drop it from browser storage, hide it in
    // the user's folder.
    if (isEmpty) {
      if (location === "browser") {
        await directory.removeEntry(name).catch(() => {});
      }
      continue;
    }
    recordings.push({
      name,
      sizeBytes: file?.size ?? 0,
      lastModified: file?.lastModified ?? Date.now(),
      location,
      active,
      file: async () => await fileHandle.getFile(),
      handle: fileHandle,
      remove: async () => {
        await directory.removeEntry(name);
      },
    });
  }
  return recordings;
}

/** Oldest first: what follows "live-" or "clip-" starts with the time. */
const byStart = (a: LiveRecording, b: LiveRecording): number =>
  a.name.slice(5).localeCompare(b.name.slice(5));

/** All recordings, newest first. The folder is only listed while it is writable. */
export async function listLiveRecordings(): Promise<LiveRecording[]> {
  const recordings = supportsLiveRecording()
    ? await listDirectory(await browserDirectory(), "browser")
    : [];
  const folder = await writableRecordingFolder();
  if (folder) {
    try {
      recordings.push(...(await listDirectory(folder, "folder")));
    } catch (error) {
      // E.g. the folder was moved or deleted; recordings in browser storage stay usable.
      console.warn("Could not list the recording folder", error);
    }
  }
  return recordings.sort((a, b) => byStart(b, a));
}

/**
 * While a folder is picked, finished recordings that could not move there yet (after a browser
 * restart it needs "Allow access" again, or a move failed) wait in browser storage up to this many
 * times the budget before the oldest are deleted, and never past what leaves one budget of the
 * browser's quota free for the recording being written.
 */
export const HELD_FOR_FOLDER_BUDGETS = 4;

/**
 * Bytes the finished recordings may take while some wait for the folder: see
 * HELD_FOR_FOLDER_BUDGETS. `reserve` (the file being written) comes off the budget limits once;
 * the quota headroom already excludes it, since `usage` counts it.
 */
async function heldCap(
  budgetBytes: number,
  recordingBytes: number,
  reserve: number,
): Promise<number> {
  let estimate: StorageEstimate = {};
  try {
    estimate = await navigator.storage.estimate();
  } catch {
    // Unknown headroom: the multiple of the budget alone limits it.
  }
  const { quota, usage } = estimate;
  const fits =
    quota != undefined && usage != undefined
      ? recordingBytes + quota - usage - budgetBytes
      : Number.POSITIVE_INFINITY;
  // Never below the plain budget: waiting for the folder doesn't delete sooner than no folder.
  return Math.max(
    budgetBytes - reserve,
    Math.min(budgetBytes * HELD_FOR_FOLDER_BUDGETS - reserve, fits),
  );
}

/** Clips of alerts kept in browser storage, and the part of the disk budget they may take. */
export const MAX_CLIPS = 50;
const CLIPS_BUDGET_SHARE = 1 / 4;

/** Delete finished ones of `recordings` (oldest first) until `fits` says that what is left does. */
async function deleteOldest(
  recordings: readonly LiveRecording[],
  fits: (left: { count: number; bytes: number }) => boolean,
): Promise<{ deleted: string[]; gone: string[] }> {
  const left = {
    count: recordings.length,
    bytes: recordings.reduce((sum, rec) => sum + rec.sizeBytes, 0),
  };
  const deleted: string[] = [];
  const gone: string[] = [];
  for (const rec of recordings) {
    if (fits(left)) {
      break;
    }
    if (rec.active) {
      continue;
    }
    // Under the recording's lock, so a move to the folder can't be copying it meanwhile.
    const result = await navigator.locks
      .request(liveRecordingLockName(rec.name), { ifAvailable: true }, async (lock) => {
        if (!lock) {
          return "busy"; // e.g. being moved right now; the next one may go instead
        }
        await rec.remove();
        return "removed";
      })
      // Already gone (moved or deleted meanwhile): its bytes are freed, but not by deleting it.
      .catch((error: unknown) =>
        error instanceof DOMException && error.name === "NotFoundError" ? "gone" : "failed",
      );
    if (result === "busy" && !(await exclusiveLocks()).has(liveRecordingLockName(rec.name))) {
      // Being finished, or just done with that: the next pass deletes it, not a newer one now
      break;
    }
    if (result === "removed" || result === "gone") {
      left.count--;
      left.bytes -= rec.sizeBytes;
    }
    if (result === "removed") {
      deleted.push(rec.name);
    } else if (result === "gone") {
      gone.push(rec.name);
    }
  }
  return { deleted, gone };
}

/**
 * Delete the oldest clips of alerts beyond their number and their share of `budgetBytes`; both are
 * `HELD_FOR_FOLDER_BUDGETS` times that while a folder is picked. The newest clip always stays.
 */
export async function evictClips(budgetBytes: number): Promise<string[]> {
  // Under the folder lock, like evictLiveRecordings
  return await navigator.locks.request(FOLDER_LOCK, async () => {
    const factor = (await getRecordingFolder()) != undefined ? HELD_FOR_FOLDER_BUDGETS : 1;
    const all = await listDirectory(await browserDirectory(), "browser");
    return (await deleteOldestClips(all, budgetBytes, factor)).deleted;
  });
}

async function deleteOldestClips(
  recordings: readonly LiveRecording[],
  budgetBytes: number,
  factor: number,
): Promise<{ deleted: string[]; gone: string[] }> {
  const clips = recordings.filter((rec) => isClip(rec.name)).sort(byStart);
  const newestBytes = clips.pop()?.sizeBytes ?? 0;
  return await deleteOldest(
    clips,
    ({ count, bytes }) =>
      count + 1 <= MAX_CLIPS * factor &&
      bytes + newestBytes <= budgetBytes * CLIPS_BUDGET_SHARE * factor,
  );
}

/**
 * Delete the oldest finished recordings in browser storage until they and `activeBytes` (the file
 * being written) fit `budgetBytes`, or `HELD_FOR_FOLDER_BUDGETS` times that while a folder is
 * picked. Never touches a recording that is being written. Clips of alerts count towards the
 * budget, but have limits of their own (see evictClips), applied first: after the budget was
 * lowered, they would otherwise push out every recording. If the folder can't be looked
 * up, it throws and deletes nothing: held recordings never fall back to the plain budget.
 * `held`: a folder was picked, so what was deleted had waited for it.
 */
export async function evictLiveRecordings(
  budgetBytes: number,
  activeBytes = 0,
): Promise<{ deleted: string[]; held: boolean }> {
  // Under the folder lock, so a folder picked meanwhile applies to the whole pass or none of it.
  return await navigator.locks.request(FOLDER_LOCK, async () => {
    const held = (await getRecordingFolder()) != undefined;
    // The file being written reserves at most one budget (it rotates at half of one; more only if
    // the budget was lowered meanwhile), so it can never push the cap below 0 or eat into the space
    // held for the folder beyond that.
    const reserve = Math.min(activeBytes, budgetBytes);
    const listed = await listDirectory(await browserDirectory(), "browser");
    const clips = await deleteOldestClips(listed, budgetBytes, held ? HELD_FOR_FOLDER_BUDGETS : 1);
    const freedClips = new Set([...clips.deleted, ...clips.gone]);
    const all = listed.filter((rec) => !freedClips.has(rec.name));
    const total = all.reduce((sum, rec) => sum + rec.sizeBytes, 0);
    const cap = held ? await heldCap(budgetBytes, total, reserve) : budgetBytes - reserve;
    const recordings = all.filter((rec) => !isClip(rec.name)).sort(byStart);
    const clipBytes = total - recordings.reduce((sum, rec) => sum + rec.sizeBytes, 0);
    const { deleted } = await deleteOldest(recordings, ({ bytes }) => bytes + clipBytes <= cap);
    return { deleted, held };
  });
}

/**
 * A finished recording by name, wherever it is now: browser storage, or the folder it was moved
 * to. Undefined once it was deleted (e.g. evicted to fit the disk budget).
 */
export async function findLiveRecording(name: string): Promise<File | undefined> {
  const inBrowser = await (await browserDirectory()).getFileHandle(name).catch(() => undefined);
  if (inBrowser) {
    return await inBrowser.getFile();
  }
  const folder = await getRecordingFolder().catch(() => undefined);
  const permission = await folder?.queryPermission({ mode: "read" }).catch(() => "denied");
  if (!folder || permission !== "granted") {
    return undefined;
  }
  const moved = await folder.getFileHandle(name).catch(() => undefined);
  return await moved?.getFile();
}

/**
 * Move finished recordings from browser storage to the picked folder, if one is writable. Throws
 * after the rest are moved if some could not be: those stay in browser storage.
 */
export async function moveLiveRecordingsToFolder(): Promise<void> {
  const folder = await writableRecordingFolder();
  if (!folder) {
    return;
  }
  const failed: string[] = [];
  for (const rec of await listDirectory(await browserDirectory(), "browser")) {
    if (rec.active) {
      continue;
    }
    // The folder this move started with may have been replaced or forgotten meanwhile.
    const current = await getRecordingFolder();
    if (!current || !(await current.isSameEntry(folder))) {
      break;
    }
    // Copy under the lock, so no recorder starts writing to the same name meanwhile.
    await navigator.locks.request(
      liveRecordingLockName(rec.name),
      { ifAvailable: true },
      async (lock) => {
        if (!lock) {
          return;
        }
        const source = await rec.file();
        // A copy from an earlier, interrupted move: never delete it, only replace it.
        // Only "not found" means absent: anything else (e.g. a directory of that name) is kept.
        const existed = await folder.getFileHandle(rec.name).then(
          () => true,
          (error: unknown) => !(error instanceof DOMException && error.name === "NotFoundError"),
        );
        const copied = await folder
          .getFileHandle(rec.name, { create: true })
          .then(async (target) => {
            // Written to a swap file, so a failed copy leaves an earlier one as it was.
            await source.stream().pipeTo(await target.createWritable());
            return (await target.getFile()).size === source.size;
          })
          .catch(() => false);
        // Only a complete copy may replace the browser one; a partial one would be listed twice.
        if (copied) {
          await rec.remove();
          return;
        }
        failed.push(rec.name);
        if (!existed) {
          await folder.removeEntry(rec.name).catch(() => {});
        }
      },
    );
  }
  if (failed.length > 0) {
    throw new Error(
      `Could not move ${failed.length} recording(s) to the folder; they stay in browser storage.`,
    );
  }
}
