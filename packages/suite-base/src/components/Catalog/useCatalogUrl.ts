// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import Log from "@digitalis/log";
import { useAppLaunch } from "@digitalis/suite-base/util/appLaunch";
import { proxiedFetch } from "@digitalis/suite-base/util/httpProxy";
import { toError } from "@digitalis/suite-base/util/toError";

import { CatalogError, ServedCatalog, parseCatalog, parseMoments } from "./catalogUrl";
import { CatalogBackend, CatalogRecording } from "./types";

const log = Log.getLogger(__filename);

/** A name for the catalog until it loads; a URL that doesn't parse fails in the fetch instead. */
function hostOf(url: string): string {
  try {
    return new URL(url, window.location.href).hostname;
  } catch {
    return url;
  }
}

/** How long to wait before reloading a catalog that its server is still indexing. */
const MIN_RELOAD_MS = 5000;

/** Resolves after `ms`; rejects when `signal` aborts. */
async function wait(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(toError(signal.reason));
    });
  });
}

type Topics = CatalogRecording["topics"];
type Loaded = { recording: CatalogRecording; entry: Record<string, unknown> };

/** Whether recordings of two loads are the same. Remembers topics, which many of them share. */
function createComparison(): (a: Loaded, b: Loaded) => boolean {
  const comparedTopics = new Map<Topics, Map<Topics, boolean>>();
  const hasSameTopics = (before: Topics, after: Topics) => {
    const compared = comparedTopics.get(before) ?? new Map<Topics, boolean>();
    comparedTopics.set(before, compared);
    const isSame = compared.get(after) ?? _.isEqual(before, after);
    compared.set(after, isSame);
    return isSame;
  };
  // The number of a topic set can change while its topics stay the same
  const rest = ({ entry }: Loaded) => ({ ...entry, topicSet: undefined });
  return (a, b) =>
    hasSameTopics(a.recording.topics, b.recording.topics) && _.isEqual(rest(a), rest(b));
}

/** The same function after every reload, so that a clip on screen doesn't start over. */
const loadPreview: CatalogBackend["loadPreview"] = async (recording, topic) =>
  recording.previews?.[topic]?.() ?? [];

/** Resolves once the page is on screen; rejects when `signal` aborts. */
async function untilVisible(signal: AbortSignal): Promise<void> {
  while (document.hidden) {
    await new Promise<void>((resolve, reject) => {
      document.addEventListener(
        "visibilitychange",
        () => {
          resolve();
        },
        { once: true, signal },
      );
      signal.addEventListener("abort", () => {
        reject(toError(signal.reason));
      });
    });
  }
}

/** The recordings a catalog URL lists, opened from their URLs with their layouts. */
export function useCatalogUrl(url: string): CatalogBackend {
  const { t } = useTranslation("catalog");
  const [catalog, setCatalog] = useState<Omit<ServedCatalog, "entries">>();
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const launch = useAppLaunch((state) => state.launch);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setCatalog(undefined);
    setError(undefined);

    // Unchanged recordings stay the same objects, so a reload doesn't restart their clips
    let shown = new Map<string, Loaded>();
    const show = ({ entries, ...parsed }: ServedCatalog) => {
      const isSame = createComparison();
      const loaded = parsed.recordings.map((recording, index): Loaded => {
        const next = { recording, entry: entries[index]! };
        const previous = shown.get(recording.id);
        return previous && isSame(previous, next) ? previous : next;
      });
      shown = new Map(loaded.map((item) => [item.recording.id, item]));
      setCatalog({ ...parsed, recordings: loaded.map(({ recording }) => recording) });
    };

    const load = async (): Promise<ServedCatalog> => {
      const response = await proxiedFetch(url, { signal });
      signal.throwIfAborted();
      if (!response.ok) {
        throw new CatalogError(`HTTP ${response.status}`, "catalogHttpError", {
          status: response.status,
        });
      }
      const json: unknown = await response.json();
      signal.throwIfAborted();
      const parsed = parseCatalog(json, response.url || url);
      show(parsed);
      return parsed;
    };

    void (async () => {
      try {
        let startedMs = performance.now();
        let current = await load();
        while (current.progress) {
          // A large catalog takes a while to load, so it reloads less often
          const loadMs = performance.now() - startedMs;
          await wait(Math.max(MIN_RELOAD_MS, 10 * loadMs), signal);
          await untilVisible(signal);
          startedMs = performance.now();
          try {
            current = await load();
          } catch (err) {
            // The recordings stay on screen while the server is away
            log.debug("Could not reload the catalog", err);
          }
          signal.throwIfAborted();
        }
      } catch (err) {
        if (signal.aborted) {
          return;
        }
        // Schema errors have their own messages; anything else (network, JSON) is passed on.
        setError(
          err instanceof CatalogError
            ? t(err.key, err.params)
            : t("catalogLoadError", { reason: toError(err).message }),
        );
      }
    })();
    return () => {
      controller.abort();
    };
  }, [url, t, revision]);

  // Opened offline: load it once the connection is back
  useEffect(() => {
    if (error == undefined) {
      return;
    }
    const retry = () => {
      setRevision((previous) => previous + 1);
    };
    window.addEventListener("online", retry);
    return () => {
      window.removeEventListener("online", retry);
    };
  }, [error]);

  const searchUrl = catalog?.searchUrl;
  // On its own, so that it stays the same function when the catalog is loaded again
  const searchMoments = useMemo(
    (): CatalogBackend["searchMoments"] =>
      searchUrl
        ? async (text, signal, recordingIds) => {
            const requestUrl = new URL(searchUrl);
            const init: RequestInit = { signal };
            if (recordingIds) {
              // Too many ids for a URL
              init.method = "POST";
              init.headers = { "Content-Type": "application/json" };
              init.body = JSON.stringify({ q: text, recordings: recordingIds });
            } else {
              requestUrl.searchParams.set("q", text);
            }
            const response = await proxiedFetch(requestUrl.href, init);
            if (!response.ok) {
              throw new Error(t("catalogHttpError", { status: response.status }));
            }
            return parseMoments(await response.json(), response.url || requestUrl.href);
          }
        : undefined,
    [searchUrl, t],
  );
  return useMemo(
    (): CatalogBackend => ({
      id: url,
      name: catalog?.name ?? hostOf(url),
      recordings: catalog?.recordings ?? [],
      progress:
        catalog == undefined && error == undefined ? { done: 0, total: 1 } : catalog?.progress,
      error,
      rescan: async () => {
        setRevision((previous) => previous + 1);
      },
      open: async ({ source, layoutUrl, name }: CatalogRecording, options) => {
        if (source.type !== "local-file") {
          // The name titles the window and recents instead of the URL
          launch(
            {
              ds: source.type,
              dsParams: { url: source.url, name },
              layoutUrl,
              time: options?.time,
            },
            options,
          );
        }
      },
      searchMoments,
      loadPreview,
    }),
    [catalog, searchMoments, error, url, launch],
  );
}
