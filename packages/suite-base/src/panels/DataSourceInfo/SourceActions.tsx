// SPDX-License-Identifier: MPL-2.0

import { Button, LinearProgress, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { formatByteSize } from "@digitalis/den/format";
import { TempBuffer } from "@digitalis/mcap-core";
import { useCompare } from "@digitalis/suite-base/components/Compare/CompareContext";
import { CompareSidesEditor } from "@digitalis/suite-base/components/Compare/CompareSidesEditor";
import {
  compareSourceFor,
  useShowCompareDialog,
} from "@digitalis/suite-base/components/Compare/compareDialogStore";
import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import Stack from "@digitalis/suite-base/components/Stack";
import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { mergeArgs } from "@digitalis/suite-base/util/compareSides";
import { downloadFiles } from "@digitalis/suite-base/util/download";
import { formatHms } from "@digitalis/suite-base/util/formatTime";
import { customTypography } from "@digitalis/theme";

const useStyles = makeStyles()((theme) => ({
  numeric: {
    fontFeatureSettings: `${customTypography.fontFeatureSettings}, "zero"`,
  },
  progress: {
    marginTop: theme.spacing(0.5),
  },
}));

const selectLiveStats = (ctx: MessagePipelineContext) => ctx.playerState.activeData?.liveStats;
const selectTotalBytes = (ctx: MessagePipelineContext) =>
  ctx.playerState.activeData?.totalBytesReceived;
const selectExportLiveHistory = (ctx: MessagePipelineContext) => ctx.exportLiveHistory;

/** Wall-clock time that re-renders the caller every `intervalMs`. */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      clearInterval(id);
    };
  }, [intervalMs]);
  return now;
}

/** "live-2026-11-07T10-30-00.mcap" */
function liveHistoryFileName(now: Date): string {
  return `live-${now.toISOString().slice(0, 19).replace(/:/g, "-")}.mcap`;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Stack>
      <Typography variant="overline" color="textSecondary">
        {label}
      </Typography>
      {children}
    </Stack>
  );
}

/** Live sources with a rolling history: session totals, history fill and saving it to MCAP. */
function LiveHistory(): React.JSX.Element | null {
  const { t, i18n } = useTranslation("dataSourceInfo");
  const { classes } = useStyles();
  const stats = useMessagePipeline(selectLiveStats);
  const totalBytes = useMessagePipeline(selectTotalBytes) ?? 0;
  const exportLiveHistory = useMessagePipeline(selectExportLiveHistory);
  const now = useNow(1000);
  const [saveState, setSaveState] = useState<
    { status: "saving" } | { status: "saved" } | { status: "failed"; error: string } | undefined
  >();

  if (!stats) {
    return null;
  }

  const connectedMs = stats.connectedAtMs == undefined ? 0 : now - stats.connectedAtMs;
  // Called straight from the click: the player snapshots the history before its first await, so
  // what is in the history at the click is what gets saved.
  const save = async () => {
    if (!exportLiveHistory) {
      return;
    }
    const fileName = liveHistoryFileName(new Date());
    setSaveState({ status: "saving" });
    try {
      // The whole file is built in memory, bounded by the history memory limit.
      const file = new TempBuffer();
      await exportLiveHistory(file);
      downloadFiles([{ blob: new Blob([file.get() as Uint8Array<ArrayBuffer>]), fileName }]);
      setSaveState({ status: "saved" });
    } catch (err) {
      setSaveState({ status: "failed", error: String(err) });
    }
  };

  return (
    <Stack direction="row" gap={3} flexWrap="wrap" alignItems="flex-end">
      {stats.connectedAtMs != undefined && (
        <Field label={t("session")}>
          <Typography className={classes.numeric} variant="body2">
            {t("sessionValue", {
              duration: formatHms(connectedMs, { withMillis: false }),
              size: formatByteSize(totalBytes),
              rate: formatByteSize(connectedMs > 0 ? (totalBytes * 1000) / connectedMs : 0),
            })}
          </Typography>
        </Field>
      )}
      <Field label={t("history")}>
        <Typography className={classes.numeric} variant="body2">
          {t("historyValue", {
            messages: stats.historyMessages.toLocaleString(i18n.language),
            size: formatByteSize(stats.historyBytes),
            limit: formatByteSize(stats.historyLimitBytes),
          })}
        </Typography>
        <LinearProgress
          variant="determinate"
          value={Math.min(100, (100 * stats.historyBytes) / Math.max(1, stats.historyLimitBytes))}
          className={classes.progress}
        />
      </Field>
      {exportLiveHistory && (
        <Stack direction="row" alignItems="center" gap={1}>
          <Button
            size="small"
            variant="outlined"
            disabled={saveState?.status === "saving" || stats.historyMessages === 0}
            title={t("saveHistoryTitle")}
            onClick={() => void save()}
          >
            {saveState?.status === "saving" ? t("savingHistory") : t("saveHistory")}
          </Button>
          {saveState?.status === "saved" && (
            <Typography color="textSecondary" variant="body2">
              {t("savedHistory")}
            </Typography>
          )}
          {saveState?.status === "failed" && (
            <Typography color="error" variant="body2">
              {t("saveHistoryFailed", { error: saveState.error })}
            </Typography>
          )}
        </Stack>
      )}
    </Stack>
  );
}

/** Compare the open files side by side, edit which recordings are compared, or merge them again. */
function CompareActions({ comparing }: { comparing: boolean }): React.JSX.Element | null {
  const { t } = useTranslation("dataSourceInfo");
  const { t: tCompare } = useTranslation("compare");
  const comparison = useCompare();
  const {
    selectSource,
    selectedSource,
    selectedRecordings,
    selectedWithCookies,
    availableSources,
  } = usePlayerSelection();
  const showCompare = useShowCompareDialog();
  const canCompare =
    selectedSource != undefined &&
    selectedRecordings != undefined &&
    compareSourceFor(selectedRecordings, availableSources) != undefined;

  return (
    <>
      {comparison && (
        <Field label={tCompare("recordings")}>
          <CompareSidesEditor />
        </Field>
      )}
      {canCompare && (
        <Stack direction="row" gap={0.5} flexWrap="wrap">
          <Button
            size="small"
            variant="outlined"
            title={comparing ? t("editCompareHint") : t("compareFilesHint")}
            onClick={showCompare}
          >
            {comparing ? t("editCompare") : t("compareFiles")}
          </Button>
          {/* Merging the very same files again: a file shared by every side is opened once */}
          {comparing && (
            <Button
              size="small"
              variant="text"
              title={t("mergeFilesHint")}
              onClick={() => {
                void selectSource(
                  selectedSource.id,
                  mergeArgs(selectedSource, selectedRecordings, {
                    withCookies: selectedWithCookies === true,
                  }),
                );
              }}
            >
              {t("mergeFiles")}
            </Button>
          )}
        </Stack>
      )}
    </>
  );
}

/** What can be done with the source itself: save a live history, compare or merge recordings. */
export function SourceActions({ comparing }: { comparing: boolean }): React.JSX.Element {
  return (
    <Stack gap={1.5}>
      <LiveHistory />
      <CompareActions comparing={comparing} />
    </Stack>
  );
}
