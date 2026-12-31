// SPDX-License-Identifier: MPL-2.0

import { type Time } from "@foxglove/rostime";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDebounce } from "use-debounce";

import Log from "@digitalis/log";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";
import { ButtonBase, Typography } from "@digitalis/suite-base/ui";
import { needsHttpProxy, proxiedFetch } from "@digitalis/suite-base/util/httpProxy";
import { toError } from "@digitalis/suite-base/util/toError";

import { formatCatalogTime } from "./CatalogEvents";
import classes from "./CatalogMomentResults.module.css";
import { filterRecordings, splitQuery } from "./search";
import { CatalogBackend, CatalogMoments, CatalogRecording } from "./types";
import { untilVisible, wait } from "./waiting";

const log = Log.getLogger(__filename);

const DEBOUNCE_MS = 400;
/** A single letter is still being typed. */
const MIN_LENGTH = 2;
/** How soon a search is repeated while the catalog is still reading pictures. */
const REPEAT_MS = 10_000;
const MAX_REPEAT_MS = 5 * 60_000;

type Results = { request: string } & ({ found: CatalogMoments } | { error: string });

/** Whether a query has the free text that pictures are searched for. */
export function hasPictureText(query: string, timeZone: string | undefined): boolean {
  return splitQuery(query, timeZone).text.length >= MIN_LENGTH;
}

function MomentImage({ url }: { url: string }): React.JSX.Element {
  const [proxiedUrl, setProxiedUrl] = useState<string>();
  const isProxied = needsHttpProxy(url);

  // Browsers block http:// images on an https page, so load those through the proxy
  useEffect(() => {
    if (!isProxied) {
      return;
    }
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void (async () => {
      try {
        const response = await proxiedFetch(url, { signal: controller.signal });
        const blob = response.ok ? await response.blob() : undefined;
        if (blob && !controller.signal.aborted) {
          // eslint-disable-next-line @digitalis/no-object-url -- revoked by this effect's cleanup
          objectUrl = URL.createObjectURL(blob);
          setProxiedUrl(objectUrl);
        }
      } catch {
        // The tile stays without its picture; it can still be opened
      }
    })();
    return () => {
      controller.abort();
      setProxiedUrl(undefined);
      if (objectUrl != undefined) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [isProxied, url]);

  return <img className={classes.image} src={isProxied ? proxiedUrl : url} alt="" loading="lazy" />;
}

/** Takes the place of a moment, so that nothing moves once the first ones are found */
function EmptyMoment(): React.JSX.Element {
  return (
    <div className={classes.emptyMoment} aria-hidden>
      <div className={classes.image} />
      <Typography variant="body2">&nbsp;</Typography>
      <Typography variant="caption">&nbsp;</Typography>
    </div>
  );
}

/** Moments whose camera pictures show what the query's free text describes. */
export function CatalogMomentResults({
  recordings,
  isLimited = false,
  query,
  searchMoments,
  titleOf,
  onOpen,
}: {
  /** Those to search in. */
  recordings: readonly CatalogRecording[];
  /** Whether the catalog has others that must not be found. */
  isLimited?: boolean;
  query: string;
  searchMoments: NonNullable<CatalogBackend["searchMoments"]>;
  titleOf: (recording: CatalogRecording) => string;
  onOpen: (recording: CatalogRecording, time: Time) => void;
}): React.JSX.Element | undefined {
  const { t } = useTranslation("catalog");
  const { timeZone } = useAppTimeFormat();
  const { filters, text } = useMemo(() => splitQuery(query, timeZone), [query, timeZone]);
  const wanted = useMemo(
    () => filterRecordings(recordings, filters, timeZone),
    [recordings, filters, timeZone],
  );
  const recordingsById = useMemo(() => new Map(wanted.map((r) => [r.id, r])), [wanted]);
  // The catalog searches only in these, because it returns no more than the best hits.
  // As a string, so that reloading the same recordings doesn't search again.
  const request = useMemo(() => {
    const recordingIds =
      isLimited || wanted.length < recordings.length ? wanted.map((r) => r.id) : undefined;
    return JSON.stringify({ text, recordingIds })!;
  }, [text, isLimited, wanted, recordings]);
  const [settledRequest] = useDebounce(request, DEBOUNCE_MS);
  const [results, setResults] = useState<Results>();

  useEffect(() => {
    const { text: searchText, recordingIds } = JSON.parse(settledRequest) as {
      text: string;
      recordingIds?: string[];
    };
    if (searchText.length < MIN_LENGTH) {
      return;
    }
    if (recordingIds?.length === 0) {
      setResults({ request: settledRequest, found: { moments: [] } });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const search = async () => {
      const found = await searchMoments(searchText, signal, recordingIds);
      signal.throwIfAborted();
      setResults({ request: settledRequest, found });
      return found;
    };
    void (async () => {
      try {
        let { searched = 0, total = 0 } = await search();
        let repeatMs = REPEAT_MS;
        while (searched < total) {
          await wait(repeatMs, signal);
          await untilVisible(signal);
          // Some recordings may never be read, so ask less often while nothing changes
          repeatMs = Math.min(2 * repeatMs, MAX_REPEAT_MS);
          try {
            const next = await search();
            if (next.searched !== searched) {
              repeatMs = REPEAT_MS;
            }
            ({ searched = 0, total = 0 } = next);
          } catch (err: unknown) {
            // The moments found so far stay on screen while the server is away
            log.debug("Could not repeat the search", err);
          }
          signal.throwIfAborted();
        }
      } catch (err: unknown) {
        if (!signal.aborted) {
          setResults({ request: settledRequest, error: toError(err).message });
        }
      }
    })();
    return () => {
      controller.abort();
    };
  }, [settledRequest, searchMoments]);

  if (text.length < MIN_LENGTH) {
    return undefined;
  }
  // The last results stay while the next ones load, so that typing doesn't make the list jump
  const found = results && "found" in results ? results.found : undefined;
  const moments = (found?.moments ?? []).flatMap((moment) => {
    const recording = recordingsById.get(moment.recordingId);
    return recording ? [{ ...moment, recording }] : [];
  });
  const { searched, total } = found ?? {};
  const status =
    results?.request !== request
      ? t("searchingPictures")
      : "error" in results
        ? t("searchPicturesError", { reason: results.error })
        : searched != undefined && total != undefined && searched < total
          ? t("searchedPictures", { searched, total })
          : moments.length === 0
            ? t("noPictures")
            : undefined;

  return (
    <section className={classes.root} aria-label={t("inPictures")}>
      <div className={classes.heading}>
        <Typography variant="subtitle2">{t("inPictures")}</Typography>
        <Typography variant="caption" color="textSecondary" noWrap role="status">
          {status}
        </Typography>
      </div>
      <div className={classes.strip}>
        {moments.length === 0 && <EmptyMoment />}
        {moments.map(({ recording, topic, time, image }) => (
          <ButtonBase
            key={[recording.id, topic, time.sec, time.nsec].join("\n")}
            className={classes.moment}
            title={topic}
            onClick={() => {
              onOpen(recording, time);
            }}
          >
            {image != undefined ? <MomentImage url={image} /> : <div className={classes.image} />}
            <Typography variant="body2" noWrap className={classes.caption}>
              {titleOf(recording)}
            </Typography>
            <Typography variant="caption" color="textSecondary" noWrap className={classes.caption}>
              {formatCatalogTime(time, timeZone)}
            </Typography>
          </ButtonBase>
        ))}
      </div>
    </section>
  );
}
