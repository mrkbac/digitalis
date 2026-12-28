// SPDX-License-Identifier: MPL-2.0

import { type DBSchema, type IDBPDatabase, openDB } from "idb";

import Logger from "@digitalis/log";
import { cachedAccountId } from "@digitalis/suite-base/api/organization/sessionCache";
import { needsHttpProxy, proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

const log = Logger.getLogger(__filename);

// What the maps downloaded (tiles, styles, fonts, icons), so seen areas show again offline and
// don't download twice. IndexedDB instead of Cache Storage: evicting the least recently used
// entries needs their size and last use.

const DB_NAME = "digitalis-map-cache";
const MAX_BYTES = 256 * 1024 * 1024;
/** Of what the browser grants the site, which recordings and the offline app need too */
const MAX_QUOTA_SHARE = 0.1;
const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
/** Eviction frees down to this share of the limit, so it doesn't run on every write */
const EVICT_TO = 0.9;
/** The last use is written at most this often, so showing a tile rarely writes */
const TOUCH_INTERVAL_MS = 10 * 60 * 1000;
/** How long a dead or slow connection may hold up something that is saved */
const SLOW_NETWORK_MS = 3000;
/** When MapLibre asks again for a tile that was shown past its expiry */
const STALE_RETRY_MS = 5 * 60 * 1000;

/** Providers whose terms don't allow keeping tiles for offline use: only the browser caches them. */
const NOT_STORED_HOSTS =
  /(^|\.)(openstreetmap\.org|arcgisonline\.com|arcgis\.com|google\.com|tile\.googleapis\.com|mapbox\.com|virtualearth\.net)$/;

/** One Cache-Control directive: its name, and all up to the next comma outside quotes */
const CACHE_DIRECTIVE = /([^\s=,]+)(?:\s*=((?:"[^"]*"|[^",])*))?/g;

type Meta = {
  size: number;
  used: number;
  expires: number;
  /** Where a redirect led, without its query: relative URLs in a style resolve against it */
  redirectedTo?: string;
};

interface MapCacheSchema extends DBSchema {
  meta: { key: string; value: Meta; indexes: { used: number } };
  data: { key: string; value: ArrayBuffer };
  /** "size": of all entries. "clears": how often they were cleared, to drop older downloads. */
  total: { key: string; value: number };
}

export type MapResource = {
  data: ArrayBuffer;
  /** After redirects; relative URLs in a style resolve against it */
  url: string;
  cacheControl?: string;
  expires?: string;
  etag?: string;
};

/** A server's error answer, unlike the TypeError of a request that got no answer. */
export class HttpError extends Error {
  public constructor(
    public readonly status: number,
    public readonly statusText: string,
    url: string,
  ) {
    super(`${statusText} (${status}): ${url}`);
  }
}

/** Cookies authorize same-origin requests, and can't be told apart here, so those aren't saved. */
export function isStorable(url: string): boolean {
  const parsed = URL.parse(url);
  return (
    (parsed?.protocol === "http:" || parsed?.protocol === "https:") &&
    parsed.origin !== location.origin &&
    !NOT_STORED_HOSTS.test(parsed.hostname)
  );
}

/**
 * A one-way hash of the whole URL and the signed-in account. An API key or token in the URL isn't
 * kept, and what it loaded is only found again by the same account with the same key. Undefined
 * where the browser can't hash (an insecure page): then nothing is saved.
 */
export async function cacheKey(url: string): Promise<string | undefined> {
  if (!globalThis.isSecureContext) {
    return undefined;
  }
  const text = JSON.stringify([cachedAccountId() ?? "", url]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(digest).toHex();
}

/**
 * Until when a response may be shown without asking the server, or undefined if it must not be
 * kept. Without caching headers it is only a fallback for when the server can't be reached.
 */
export function expiryOf(headers: Headers, now: number): number | undefined {
  const cacheControl = headers.get("Cache-Control")?.toLowerCase() ?? "";
  const directives = new Map<string, string>();
  for (const [, name, value] of cacheControl.matchAll(CACHE_DIRECTIVE)) {
    if (!directives.has(name!)) {
      directives.set(name!, value?.trim() ?? "");
    }
  }
  if (directives.has("no-store")) {
    return undefined;
  }
  if (directives.has("no-cache")) {
    return now;
  }
  const maxAge = directives.get("max-age");
  if (maxAge != undefined) {
    // An invalid age counts as expired. The Age header isn't readable cross-origin unless the
    // server exposes it
    const seconds = Number(/^("?)(\d+)\1$/.exec(maxAge)?.[2] ?? 0);
    return now + Math.max(0, seconds - Number(headers.get("Age") ?? 0)) * 1000;
  }
  const expires = Date.parse(headers.get("Expires") ?? "");
  return Number.isNaN(expires) ? now : expires;
}

let database: Promise<IDBPDatabase<MapCacheSchema>> | undefined;

async function open(): Promise<IDBPDatabase<MapCacheSchema>> {
  if (database) {
    return await database;
  }
  const forget = () => {
    if (database === opening) {
      database = undefined;
    }
  };
  const opening = openDB<MapCacheSchema>(DB_NAME, 1, {
    upgrade(db) {
      db.createObjectStore("meta").createIndex("used", "used");
      db.createObjectStore("data");
      db.createObjectStore("total");
    },
    blocking() {
      forget();
      void opening.then((db) => {
        db.close();
      });
    },
    terminated: forget,
  });
  database = opening;
  opening.catch(forget);
  return await opening;
}

let limitPromise: Promise<number> | undefined;
async function maxBytes(): Promise<number> {
  limitPromise ??= (async () => {
    const quota = await navigator.storage.estimate().then(
      (estimate) => estimate.quota,
      () => undefined,
    );
    return Math.min(MAX_BYTES, (quota ?? Infinity) * MAX_QUOTA_SHARE);
  })();
  return await limitPromise;
}

let savedState: "empty" | "saved" = "empty";
const savedListeners = new Set<() => void>();

function setSavedState(state: typeof savedState): void {
  if (savedState !== state) {
    savedState = state;
    for (const listener of savedListeners) {
      listener();
    }
  }
}

/** Whether anything is saved, as far as this tab knows; `subscribeSavedMaps` tells of changes. */
export function hasSavedMaps(): boolean {
  return savedState === "saved";
}

/** Also looks up what earlier visits saved. Returns the unsubscribe function. */
export function subscribeSavedMaps(listener: () => void): () => void {
  savedListeners.add(listener);
  void (async () => {
    try {
      if (((await (await open()).get("total", "size")) ?? 0) > 0) {
        setSavedState("saved");
      }
    } catch (error) {
      log.debug("Map cache unavailable", error);
    }
  })();
  return () => {
    savedListeners.delete(listener);
  };
}

type Entry = Meta & { data: ArrayBuffer };

/** Where a download is saved, unless the cache was cleared since it started */
type Slot = { key: string; clears: number };

/** Undefined when storage is unavailable (private window). */
async function read(key: string): Promise<{ slot: Slot; entry?: Entry } | undefined> {
  try {
    const tx = (await open()).transaction(["meta", "data", "total"]);
    const [meta, data, clears] = await Promise.all([
      tx.objectStore("meta").get(key),
      tx.objectStore("data").get(key),
      tx.objectStore("total").get("clears"),
    ]);
    const slot = { key, clears: clears ?? 0 };
    if (!meta || !data) {
      return { slot };
    }
    if (Date.now() - meta.used > TOUCH_INTERVAL_MS) {
      void touch(key).catch(() => {});
    }
    return { slot, entry: { ...meta, data } };
  } catch (error) {
    log.debug("Map cache unavailable", error);
    return undefined;
  }
}

async function touch(key: string): Promise<void> {
  const tx = (await open()).transaction("meta", "readwrite");
  const meta = await tx.store.get(key);
  if (meta) {
    await tx.store.put({ ...meta, used: Date.now() }, key);
  }
  await tx.done;
}

async function write({ key, clears }: Slot, entry: Entry): Promise<void> {
  const { data, ...meta } = entry;
  const limit = await maxBytes();
  try {
    const tx = (await open()).transaction(["meta", "data", "total"], "readwrite");
    const done = tx.done;
    // A failed request also rejects `done`; the catch below handles whichever comes first
    done.catch(() => {});
    const totals = tx.objectStore("total");
    const [previous, before, clearsNow] = await Promise.all([
      tx.objectStore("meta").get(key),
      totals.get("size"),
      totals.get("clears"),
    ]);
    if ((clearsNow ?? 0) !== clears) {
      return;
    }
    const total = (before ?? 0) - (previous?.size ?? 0) + meta.size;
    await Promise.all([
      tx.objectStore("meta").put(meta, key),
      tx.objectStore("data").put(data, key),
      totals.put(total, "size"),
    ]);
    await done;
    setSavedState("saved");
    if (total > limit) {
      await evict(limit * EVICT_TO);
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "QuotaExceededError") {
      // The disk is full: make room for the rest of the app, and for the next tile
      await evict(((await (await open()).get("total", "size")) ?? 0) / 2);
      return;
    }
    throw error;
  }
}

/** Deletes the least recently used entries until the rest fit. */
async function evict(target: number): Promise<void> {
  const tx = (await open()).transaction(["meta", "data", "total"], "readwrite");
  const totals = tx.objectStore("total");
  let total = (await totals.get("size")) ?? 0;
  let cursor = await tx.objectStore("meta").index("used").openCursor();
  while (cursor && total > target) {
    total -= cursor.value.size;
    void tx.objectStore("data").delete(cursor.primaryKey);
    void cursor.delete();
    cursor = await cursor.continue();
  }
  await totals.put(total, "size");
  await tx.done;
  setSavedState(total > 0 ? "saved" : "empty");
}

async function remove(key: string): Promise<void> {
  const tx = (await open()).transaction(["meta", "data", "total"], "readwrite");
  const totals = tx.objectStore("total");
  const meta = await tx.objectStore("meta").get(key);
  const total = ((await totals.get("size")) ?? 0) - (meta?.size ?? 0);
  if (meta) {
    await totals.put(total, "size");
    await tx.objectStore("meta").delete(key);
    await tx.objectStore("data").delete(key);
  }
  await tx.done;
  setSavedState(total > 0 ? "saved" : "empty");
}

/**
 * Forget every saved tile, style, font and icon. Downloads that already started, in any tab, are
 * not saved either. Rejects if the browser's storage fails.
 */
export async function clearMapCache(): Promise<void> {
  const tx = (await open()).transaction(["meta", "data", "total"], "readwrite");
  const done = tx.done;
  // A failed request also rejects `done`; the caller gets whichever comes first
  done.catch(() => {});
  const totals = tx.objectStore("total");
  const clears = (await totals.get("clears")) ?? 0;
  await Promise.all([
    tx.objectStore("meta").clear(),
    tx.objectStore("data").clear(),
    totals.delete("size"),
    totals.put(clears + 1, "clears"),
    done,
  ]);
  setSavedState("empty");
}

function withoutQuery(url: string): string {
  const { origin, pathname } = new URL(url);
  return origin + pathname;
}

async function download(
  slot: Slot | undefined,
  url: string,
  init: RequestInit,
): Promise<MapResource> {
  const forget = () => {
    if (slot) {
      remove(slot.key).catch((error: unknown) => {
        log.debug("Not deleting map data", error);
      });
    }
  };
  // Asked first: the answer changes when another request finds the extension gone
  const isProxied = needsHttpProxy(url);
  const response = await proxiedFetch(url, init);
  if (!response.ok) {
    // Gone, or no longer allowed
    if ([401, 403, 404, 410].includes(response.status)) {
      forget();
    }
    throw new HttpError(response.status, response.statusText, url);
  }
  const data = await response.arrayBuffer();
  // Proxy extension 1.4 and older don't say where a response came from (its `url` is empty). They
  // load http:// servers, usually local or self-hosted, so the requested address counts for those.
  const source = response.url || (isProxied ? url : "");
  const now = Date.now();
  const expires = expiryOf(response.headers, now);
  // A login or error page answered with status 200 is not a tile
  const isPage = response.headers.get("Content-Type")?.startsWith("text/html") === true;
  // Checked again: a redirect may lead to a provider that forbids saving
  if (expires == undefined || !isStorable(source)) {
    forget();
  } else if (slot && !isPage && data.byteLength <= MAX_ENTRY_BYTES) {
    // Copied: MapLibre transfers the original to its worker
    const entry = {
      data: data.slice(0),
      size: data.byteLength,
      used: now,
      expires,
      ...(response.redirected ? { redirectedTo: withoutQuery(response.url) } : {}),
    };
    write(slot, entry).catch((error: unknown) => {
      log.debug("Not saving map data", error);
    });
  }
  return {
    data,
    url: response.url || url,
    cacheControl: response.headers.get("Cache-Control") ?? undefined,
    expires: response.headers.get("Expires") ?? undefined,
    etag: response.headers.get("ETag") ?? undefined,
  };
}

/**
 * Load a map resource: a saved copy while it is fresh, else from the server, and the saved copy
 * again when the server can't be reached or is slow. `revalidate` asks the server first even while
 * the copy is fresh, for documents that contain other URLs.
 */
export async function loadMapResource(
  url: string,
  { revalidate, ...init }: RequestInit & { revalidate: boolean },
): Promise<MapResource> {
  const key = isStorable(url) && init.credentials !== "include" ? await cacheKey(url) : undefined;
  const { slot, entry: saved } = (key != undefined ? await read(key) : undefined) ?? {};
  init.signal?.throwIfAborted();
  if (!saved) {
    return await download(slot, url, init);
  }
  if (!revalidate && Date.now() < saved.expires) {
    return {
      data: saved.data,
      url: saved.redirectedTo ?? url,
      expires: new Date(saved.expires).toUTCString(),
    };
  }
  const stale = (): MapResource => ({
    data: saved.data,
    url: saved.redirectedTo ?? url,
    expires: new Date(Date.now() + STALE_RETRY_MS).toUTCString(),
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      // Not stopped by the timeout: it still updates the saved copy
      download(slot, url, init),
      new Promise<MapResource>((resolve) => {
        timer = setTimeout(() => {
          resolve(stale());
        }, SLOW_NETWORK_MS);
      }),
    ]);
  } catch (error) {
    const isRefused = error instanceof HttpError && error.status < 500 && error.status !== 429;
    if (init.signal?.aborted === true || isRefused) {
      throw error;
    }
    return stale();
  } finally {
    clearTimeout(timer);
  }
}
