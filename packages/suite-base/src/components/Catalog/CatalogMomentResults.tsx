// SPDX-License-Identifier: MPL-2.0

import { type Time } from "@foxglove/rostime";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDebounce } from "use-debounce";

import { useAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";
import { ButtonBase, Typography } from "@digitalis/suite-base/ui";
import { toError } from "@digitalis/suite-base/util/toError";

import { formatCatalogTime } from "./CatalogEvents";
import classes from "./CatalogMomentResults.module.css";
import { filterRecordings, splitQuery } from "./search";
import { CatalogBackend, CatalogMoments, CatalogRecording } from "./types";

const DEBOUNCE_MS = 400;
/** A single letter is still being typed. */
const MIN_LENGTH = 2;

type Results = { text: string } & ({ found: CatalogMoments } | { error: string });

/** Moments whose camera pictures show what the query's free text describes. */
export function CatalogMomentResults({
  recordings,
  query,
  searchMoments,
  titleOf,
  onOpen,
}: {
  recordings: readonly CatalogRecording[];
  query: string;
  searchMoments: NonNullable<CatalogBackend["searchMoments"]>;
  titleOf: (recording: CatalogRecording) => string;
  onOpen: (recording: CatalogRecording, time: Time) => void;
}): React.JSX.Element | undefined {
  const { t } = useTranslation("catalog");
  const { timeZone } = useAppTimeFormat();
  const { filters, text } = useMemo(() => splitQuery(query, timeZone), [query, timeZone]);
  const [searchText] = useDebounce(text, DEBOUNCE_MS);
  const [results, setResults] = useState<Results>();

  useEffect(() => {
    if (searchText.length < MIN_LENGTH) {
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const found = await searchMoments(searchText, controller.signal);
        controller.signal.throwIfAborted();
        setResults({ text: searchText, found });
      } catch (err: unknown) {
        if (!controller.signal.aborted) {
          setResults({ text: searchText, error: toError(err).message });
        }
      }
    })();
    return () => {
      controller.abort();
    };
  }, [searchText, searchMoments]);

  const recordingsById = useMemo(
    () => new Map(filterRecordings(recordings, filters, timeZone).map((r) => [r.id, r])),
    [recordings, filters, timeZone],
  );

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
    results?.text !== text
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
      {moments.length > 0 && (
        <div className={classes.strip}>
          {moments.map(({ recording, topic, time, image }) => (
            <ButtonBase
              key={image}
              className={classes.moment}
              title={topic}
              onClick={() => {
                onOpen(recording, time);
              }}
            >
              <img className={classes.image} src={image} alt="" loading="lazy" />
              <Typography variant="body2" noWrap className={classes.caption}>
                {titleOf(recording)}
              </Typography>
              <Typography
                variant="caption"
                color="textSecondary"
                noWrap
                className={classes.caption}
              >
                {formatCatalogTime(time, timeZone)}
              </Typography>
            </ButtonBase>
          ))}
        </div>
      )}
    </section>
  );
}
