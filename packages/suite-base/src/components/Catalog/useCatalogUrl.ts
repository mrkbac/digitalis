// SPDX-License-Identifier: MPL-2.0

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAppLaunch } from "@digitalis/suite-base/util/appLaunch";
import { needsHttpProxy, proxiedFetch } from "@digitalis/suite-base/util/httpProxy";
import { toError } from "@digitalis/suite-base/util/toError";

import { CatalogError, ServedCatalog, parseCatalog, parseMoments } from "./catalogUrl";
import { CatalogBackend, CatalogRecording } from "./types";

/** A name for the catalog until it loads; a URL that doesn't parse fails in the fetch instead. */
function hostOf(url: string): string {
  try {
    return new URL(url, window.location.href).hostname;
  } catch {
    return url;
  }
}

/** The recordings a catalog URL lists, opened from their URLs with their layouts. */
export function useCatalogUrl(url: string): CatalogBackend {
  const { t } = useTranslation("catalog");
  const [catalog, setCatalog] = useState<ServedCatalog>();
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const launch = useAppLaunch((state) => state.launch);

  useEffect(() => {
    const controller = new AbortController();
    const objectUrls: string[] = [];
    setCatalog(undefined);
    setError(undefined);
    void (async () => {
      try {
        const response = await proxiedFetch(url, { signal: controller.signal });
        controller.signal.throwIfAborted();
        if (!response.ok) {
          setError(t("catalogHttpError", { status: response.status }));
          return;
        }
        const json: unknown = await response.json();
        controller.signal.throwIfAborted();
        const parsed = parseCatalog(json, response.url || url);
        setCatalog(parsed);
        // Browsers block http:// images on an https page, so load those through the proxy
        const recordings = await Promise.all(
          parsed.recordings.map(async (recording) => {
            const { thumbnail } = recording;
            if (thumbnail == undefined || !needsHttpProxy(thumbnail)) {
              return recording;
            }
            const image = await proxiedFetch(thumbnail, { signal: controller.signal }).catch(
              () => undefined,
            );
            // A thumbnail that fails to load is left as it is; it doesn't fail the catalog
            const blob = image?.ok === true ? await image.blob().catch(() => undefined) : undefined;
            if (blob == undefined) {
              return recording;
            }
            // Cleanup may already have run; a URL made after it would never be revoked
            controller.signal.throwIfAborted();
            // eslint-disable-next-line @digitalis/no-object-url -- revoked by this effect's cleanup
            const objectUrl = URL.createObjectURL(blob);
            objectUrls.push(objectUrl);
            return { ...recording, thumbnail: objectUrl };
          }),
        );
        controller.signal.throwIfAborted();
        if (objectUrls.length > 0) {
          setCatalog({ ...parsed, recordings });
        }
      } catch (err) {
        if (controller.signal.aborted) {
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
      objectUrls.forEach((objectUrl) => {
        URL.revokeObjectURL(objectUrl);
      });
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
      progress: catalog == undefined && error == undefined ? { done: 0, total: 1 } : undefined,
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
      loadPreview: async (recording, topic) => recording.previews?.[topic]?.() ?? [],
    }),
    [catalog, searchMoments, error, url, launch],
  );
}
