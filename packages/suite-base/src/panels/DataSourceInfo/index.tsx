// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Time, subtract, toMillis, toSec } from "@foxglove/rostime";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import SearchIcon from "@mui/icons-material/Search";
import WarningIcon from "@mui/icons-material/Warning";
import {
  Alert,
  Button,
  Chip,
  InputAdornment,
  LinearProgress,
  MenuItem,
  PopoverPosition,
  Tab,
  TableSortLabel,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import * as _ from "lodash-es";
import { Fragment, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { create } from "zustand";

import { formatByteSize } from "@digitalis/den/format";
import { quoteTopicNameIfNeeded } from "@digitalis/message-path";
import CopyButton from "@digitalis/suite-base/components/CopyButton";
import { PanelVisibleContext } from "@digitalis/suite-base/components/DockPanelContext";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import { InfoTooltip } from "@digitalis/suite-base/components/InfoTooltip";
import {
  MessagePipelineContext,
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectEndTime,
  selectGetBatchIterator,
  selectInspectionIterator,
  selectPausePlayback,
  selectPlayerCapabilities,
  selectPlayerId,
  selectPlayerName,
  selectRecordingFiles,
  selectSeekPlayback,
  selectSortedTopics,
  selectStartTime,
  selectTopicStats,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import Panel from "@digitalis/suite-base/components/Panel";
import { PanelIconButton, usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import Stack from "@digitalis/suite-base/components/Stack";
import { ContextMenu } from "@digitalis/suite-base/components/TopicList/ContextMenu";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks";
import { isRecordingSource, PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { Topic } from "@digitalis/suite-base/players/types";
import { SaveConfig } from "@digitalis/suite-base/types/panels";
import {
  LIVE_RATE_WINDOW_MS,
  LiveRate,
  LiveTopicRates,
} from "@digitalis/suite-base/util/LiveTopicRates";
import { formatDuration } from "@digitalis/suite-base/util/formatTime";
import { formatTimeRaw, isAbsoluteTime } from "@digitalis/suite-base/util/time";
import { toError } from "@digitalis/suite-base/util/toError";

import { CompareView } from "./CompareView";
import {
  ActivityChart,
  ContainerDetails,
  KeyValueTable,
  QosTable,
  SchemaFields,
} from "./InspectionViews";
import { SourceActions } from "./SourceActions";
import { SourceSummary, SummaryRow } from "./SourceSummary";
import { SOURCE_INFO_BUTTONS } from "./buttons";
import { useStyles } from "./index.style";
import { aggregateBuckets, BUCKET_COUNT, inspectSourceTopics, TopicInspection } from "./inspection";
import { conflictingPolicies, parseQosProfiles, QOS_LABELS } from "./qos";
import { loadScan, scanCacheKey } from "./scanCache";
import { namespaceTotals, topicTreeRows } from "./topicTree";

const selectMetadata = (ctx: MessagePipelineContext) => ctx.getMetadata;
const selectDatatypes = (ctx: MessagePipelineContext) => ctx.datatypes;
const selectSourceUrls = (ctx: MessagePipelineContext) =>
  ctx.playerState.urlState?.parameters?.urls;

type SortKey =
  | "topic"
  | "schema"
  | "messages"
  | "rate"
  | "size"
  | "throughput"
  | "average"
  | "interval"
  | "median"
  | "jitter";

function offset(time: Time, start: Time): string {
  return `${toSec(subtract(time, start)).toFixed(2)} s`;
}

/** Intervals over twice the median, i.e. more than one missed message at a steady rate */
function GapList({
  data,
  start,
  onSeek,
}: {
  data: TopicInspection;
  start: Time;
  onSeek?: (time: Time) => void;
}): React.JSX.Element | undefined {
  const { classes } = useStyles();
  const medianNs = data.timing?.medianIntervalNs;
  if (medianNs == undefined || data.largestIntervals.length === 0) {
    return undefined;
  }
  const gaps = data.largestIntervals.filter(
    ({ nanoseconds }) => Number(nanoseconds) > 2 * medianNs,
  );
  return (
    <>
      <Typography
        variant="caption"
        color="textSecondary"
        className={classes.subheading}
        component="div"
      >
        Largest gaps (over 2× the median interval of {(medianNs / 1e6).toFixed(1)} ms)
      </Typography>
      {gaps.length === 0 ? (
        <Typography variant="body2" color="textSecondary">
          None: no interval exceeded the threshold.
        </Typography>
      ) : (
        <div className={classes.gaps}>
          {gaps.map((gap) => (
            <button
              key={String(gap.nanoseconds) + offset(gap.start, start)}
              className={classes.interval}
              disabled={!onSeek}
              title="Seek to the start of this gap"
              onClick={() => onSeek?.(gap.start)}
            >
              {(Number(gap.nanoseconds) / 1e9).toFixed(3)} s at +{offset(gap.start, start)}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** View settings, kept so the panel reopens as it was left (also as a quick panel) */
type SourceInfoConfig = {
  query?: string;
  sort?: SortKey;
  ascending?: boolean;
  rateBasis?: string;
  tree?: boolean;
  showActivity?: boolean;
  collapsed?: string[];
  tab?: string;
};

// Scans are costly: keep the current source's results when the panel closes (e.g. the quick panel
// popover) and share them with every Source info panel. One source only, so memory stays bounded.
// Keyed by player and recording range: a source that grows (still indexing) needs a new scan.
// Across reloads, scanCache keeps them per recording; `restoredAt` says they came from there.
const NO_SCANS = new Map<string, TopicInspection>();
const useScans = create<{
  key?: string;
  inspections: Map<string, TopicInspection>;
  restoredAt?: number;
}>()(() => ({
  inspections: NO_SCANS,
}));

/** A source for display and copying: login details, query (signed tokens) and fragment left out */
function withoutSecrets(source: string): string {
  // Only `scheme://` sources are URLs: a file name like `session:one.mcap` also parses as one
  const url = /^[a-z][\w+.-]*:\/\//i.test(source) ? URL.parse(source) : undefined;
  return url ? `${url.protocol}//${url.host}${url.pathname}` : source.split(/[?#]/)[0]!;
}

export function RecordingInspector({
  config,
  saveConfig,
}: {
  config: SourceInfoConfig;
  saveConfig: SaveConfig<SourceInfoConfig>;
}): React.JSX.Element {
  const { t } = useTranslation("dataSourceInfo");
  const { classes, cx } = useStyles();
  const { formatDate, formatTime, timeFormat } = useAppTimeFormat();
  const copyTopicTitle = usePanelButtonTitle(SOURCE_INFO_BUTTONS.copyTopicName);
  const topics = useMessagePipeline(selectSortedTopics);
  const getPipeline = useMessagePipelineGetter();
  // Live players emit a new topicStats map per message, so sample it instead of re-rendering per emit.
  const [topicStats, setTopicStats] = useState(() => selectTopicStats(getPipeline()));
  // Live sources show the recent rate, which drops to 0 when a publisher stops
  const [liveRates, setLiveRates] = useState(new Map<string, LiveRate>());
  // Rates are sampled every second even while hidden (they rely on regular samples). Hidden
  // (inactive tab, behind a maximized panel), the panel just doesn't re-render; showing it publishes
  // the latest sample right away.
  const visible = useContext(PanelVisibleContext);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const latestRef = useRef<{ stats: typeof topicStats; rates?: Map<string, LiveRate> }>({
    stats: topicStats,
  });
  useEffect(() => {
    let tracker = new LiveTopicRates();
    let trackedPlayerId: string | undefined;
    const id = setInterval(() => {
      const pipeline = getPipeline();
      const stats = selectTopicStats(pipeline);
      // Start over for a new player, so its rates don't build on the previous player's samples
      if (pipeline.playerState.playerId !== trackedPlayerId) {
        trackedPlayerId = pipeline.playerState.playerId;
        tracker = new LiveTopicRates();
      }
      latestRef.current = {
        stats,
        // Recordings show the rate over the whole file
        rates:
          stats && !isRecordingSource(selectPlayerCapabilities(pipeline))
            ? tracker.update(Date.now(), stats)
            : latestRef.current.rates,
      };
      if (visibleRef.current) {
        setTopicStats(stats);
        if (latestRef.current.rates) {
          setLiveRates(latestRef.current.rates);
        }
      }
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [getPipeline]);
  useEffect(() => {
    if (visible) {
      const { stats, rates } = latestRef.current;
      setTopicStats(stats);
      if (rates) {
        setLiveRates(rates);
      }
    }
  }, [visible]);
  const start = useMessagePipeline(selectStartTime);
  const end = useMessagePipeline(selectEndTime);
  const name = useMessagePipeline(selectPlayerName);
  const urls = useMessagePipeline(selectSourceUrls);
  const capabilities = useMessagePipeline(selectPlayerCapabilities);
  const seek = useMessagePipeline(selectSeekPlayback);
  const pause = useMessagePipeline(selectPausePlayback);
  const getIterator = useMessagePipeline(selectGetBatchIterator);
  const getInspectionIterator = useMessagePipeline(selectInspectionIterator);
  const getMetadata = useMessagePipeline(selectMetadata);
  const datatypes = useMessagePipeline(selectDatatypes);
  const files = useMessagePipeline(selectRecordingFiles) ?? [];
  const comparing = files.some((file) => file.topicPrefix != undefined);
  const {
    query = "",
    sort = "topic",
    ascending = true,
    rateBasis = "recording",
    tree = false,
    showActivity = true,
    tab: selectedTab = "topics",
  } = config;
  const collapsed = useMemo(() => new Set(config.collapsed), [config.collapsed]);
  // The compare tab goes away when the files are merged again
  const tab = selectedTab === "compare" && !comparing ? "topics" : selectedTab;
  const playerId = useMessagePipeline(selectPlayerId);
  const isRecording = isRecordingSource(capabilities);
  const cacheKey = isRecording ? scanCacheKey(files) : undefined;
  // The cache key carries each compared file's alignment, so a new offset starts fresh results
  const scanKey = `${playerId} ${start?.sec}.${start?.nsec}-${end?.sec}.${end?.nsec} ${cacheKey}`;
  const inspections = useScans((state) => (state.key === scanKey ? state.inspections : NO_SCANS));
  const [selected, setSelected] = useState<string>();
  const [topicMenu, setTopicMenu] = useState<{ topic: Topic; position: PopoverPosition }>();
  const [scanning, setScanning] = useState<string>();
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string>();
  const controller = useRef<AbortController>(undefined);
  const metadata = getMetadata();
  const restoredAt = useScans((state) => (state.key === scanKey ? state.restoredAt : undefined));
  // Once per source and session: after that, the session's results are the newer ones
  useEffect(() => {
    if (cacheKey == undefined || useScans.getState().key === scanKey) {
      return;
    }
    let cancelled = false;
    void loadScan(cacheKey).then((stored) => {
      if (cancelled || !stored) {
        return;
      }
      const names = new Set(getPipeline().sortedTopics.map((topic) => topic.name));
      const restored = [...stored.inspections].filter(([topic]) => names.has(topic));
      if (restored.length > 0) {
        // Topics scanned in the meantime keep their newer results
        useScans.setState((state) => ({
          key: scanKey,
          inspections: new Map([...restored, ...(state.key === scanKey ? state.inspections : [])]),
          restoredAt: stored.savedAt,
        }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, getPipeline, scanKey]);
  const schemas = [
    ...new Set(topics.flatMap((topic) => (topic.schemaName ? [topic.schemaName] : []))),
  ];
  const durationSeconds = start && end ? toSec(subtract(end, start)) : 0;
  const countFor = (topic: Topic) =>
    inspections.get(topic.name)?.count ?? topicStats?.get(topic.name)?.numMessages;
  const rateFor = (topic: Topic) => {
    const data = inspections.get(topic.name);
    if (rateBasis === "median") {
      return data?.timing?.medianHz;
    }
    if (rateBasis === "recording") {
      if (!isRecording) {
        return liveRates.get(topic.name)?.hz;
      }
      const count = countFor(topic);
      return count != undefined && durationSeconds > 0 ? count / durationSeconds : undefined;
    }
    const seconds = data?.first && data.last ? toSec(subtract(data.last, data.first)) : 0;
    return data && data.count > 1 && seconds > 0 ? (data.count - 1) / seconds : undefined;
  };
  const sortValue = (topic: Topic): string | number | undefined => {
    switch (sort) {
      case "median":
        return inspections.get(topic.name)?.timing?.medianHz;
      case "jitter":
        return inspections.get(topic.name)?.timing?.jitterNs;
      case "topic":
        return topic.name;
      case "schema":
        return topic.schemaName;
      case "throughput": {
        const data = inspections.get(topic.name);
        return data && durationSeconds > 0 ? data.bytes / durationSeconds : undefined;
      }
      case "average": {
        const data = inspections.get(topic.name);
        return data && data.count > 0 ? data.bytes / data.count : undefined;
      }
      case "messages":
        return countFor(topic);
      case "rate":
        return rateFor(topic);
      case "size":
        return inspections.get(topic.name)?.bytes;
      case "interval": {
        const interval = inspections.get(topic.name)?.largestIntervals[0];
        return interval ? Number(interval.nanoseconds) : undefined;
      }
    }
  };
  const filtered = topics
    .filter((topic) =>
      `${topic.name} ${topic.schemaName ?? ""} ${topic.aliasedFromName ?? ""}`
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
    .sort((a, b) => {
      const left = sortValue(a);
      const right = sortValue(b);
      if (left == undefined) {
        return right == undefined ? a.name.localeCompare(b.name) : 1;
      }
      if (right == undefined) {
        return -1;
      }
      const comparison =
        typeof left === "string" && typeof right === "string"
          ? left.localeCompare(right)
          : Number(left) - Number(right);
      return comparison !== 0 ? comparison * (ascending ? 1 : -1) : a.name.localeCompare(b.name);
    });
  const knownCounts = topics.map(
    (topic) => inspections.get(topic.name)?.count ?? topicStats?.get(topic.name)?.numMessages,
  );
  const total = knownCounts.reduce<number>((sum, count) => sum + (count ?? 0), 0);
  const allCountsKnown = knownCounts.every((count) => count != undefined);
  // Aliases share their recorded topic's payload: count each recorded topic once.
  const recorded = new Map(
    topics.map((topic) => [topic.aliasedFromName ?? topic.name, topic.name]),
  );
  const byteTotal = [...recorded.values()].reduce(
    (sum, recordedName) => sum + (inspections.get(recordedName)?.bytes ?? 0),
    0,
  );
  const allScanned = topics.every((topic) => inspections.has(topic.name));
  const byteShare = (bytes: number) =>
    byteTotal > 0 ? (
      <div
        className={cx(classes.share, classes.byteShare)}
        title={`${((100 * bytes) / byteTotal).toFixed(1)}% of ${
          allScanned ? "all" : "scanned"
        } message bytes`}
      >
        <div style={{ width: `${(100 * bytes) / byteTotal}%` }} />
      </div>
    ) : undefined;
  const aggregate = aggregateBuckets(inspections.values());
  const measuredCount = aggregate.reduce((sum, count) => sum + count, 0);
  const fileBytes =
    files.length > 0 && files.every((file) => file.sizeBytes != undefined)
      ? files.reduce((sum, file) => sum + (file.sizeBytes ?? 0), 0)
      : undefined;
  const channelCount = files.reduce((sum, file) => sum + file.channels.length, 0);
  const estimatedSizes = [...inspections.values()].some((data) => data.estimatedBytes);
  const filename = name?.split("?")[0]?.split(/[\\/]/).at(-1);
  const displayName = filename == undefined || filename === "" ? "Data source info" : filename;
  // Remote sources join their URLs with commas, which a query may hold too: strip each before joining
  const sourceName = (typeof urls === "string" ? [urls] : (urls ?? name?.split("\n")))
    ?.map(withoutSecrets)
    .join(" · ");
  const rows = tree
    ? topicTreeRows(filtered, collapsed, (left, right, leftKind, rightKind) => {
        const groupValue = (group: readonly Topic[], kind: "namespace" | "topic") => {
          if (kind === "topic") {
            return sortValue(group[0]!);
          }
          const totals = namespaceTotals(group, inspections, countFor);
          switch (sort) {
            case "messages":
              return totals.count;
            case "rate":
              return totals.count != undefined && durationSeconds > 0
                ? totals.count / durationSeconds
                : undefined;
            case "size":
              return totals.complete ? totals.bytes : undefined;
            case "throughput":
              return totals.complete && durationSeconds > 0
                ? totals.bytes / durationSeconds
                : undefined;
            case "average":
              return totals.complete && totals.count != undefined && totals.count > 0
                ? totals.bytes / totals.count
                : undefined;
            case "median":
            case "jitter":
            case "interval":
            case "schema":
              return undefined;
            default:
              return sortValue(group[0]!);
          }
        };
        const a = groupValue(left, leftKind);
        const b = groupValue(right, rightKind);
        if (a == undefined || b == undefined) {
          return a == undefined ? (b == undefined ? 0 : 1) : -1;
        }
        return (
          (typeof a === "string" && typeof b === "string"
            ? a.localeCompare(b)
            : Number(a) - Number(b)) * (ascending ? 1 : -1)
        );
      })
    : filtered.map((topic) => ({ kind: "topic" as const, topic, depth: 0 }));

  const sortHeading = (key: SortKey, label: string) => (
    <th aria-sort={sort === key ? (ascending ? "ascending" : "descending") : "none"}>
      <TableSortLabel
        active={sort === key}
        direction={ascending ? "asc" : "desc"}
        onClick={() => {
          saveConfig({ sort: key, ascending: sort === key ? !ascending : key === "topic" });
        }}
      >
        {label}
      </TableSortLabel>
    </th>
  );

  // A scan belongs to one alignment: stop it when the offset changes, and on unmount
  useEffect(() => () => controller.current?.abort(), [cacheKey]);

  /** Wall-clock date and time (raw for relative clocks), copied as raw `sec.nsec` */
  const timeRow = (label: string, time: Time, { ago = false } = {}): SummaryRow =>
    isAbsoluteTime(time)
      ? {
          label,
          // Seconds mode shows the raw stamp, which a date beside it would only contradict
          value:
            timeFormat === "SEC" ? formatTimeRaw(time) : `${formatDate(time)} ${formatTime(time)}`,
          sinceMs: ago ? toMillis(time) : undefined,
          copy: formatTimeRaw(time),
        }
      : { label, value: formatTimeRaw(time) };

  /** `again`: scan topics that already have results, replacing them */
  const scan = async (names: string[], { again = false } = {}) => {
    if (!start || !end || !isRecording || controller.current) {
      return;
    }
    const activeController = new AbortController();
    controller.current = activeController;
    setError(undefined);
    try {
      const pending = again ? names : names.filter((topic) => !inspections.has(topic));
      if (pending.length === 0) {
        return;
      }
      setScanning(pending.length === 1 ? pending[0] : "selected topics");
      setProgress(`0 messages · ${pending.length} topics`);
      await inspectSourceTopics({
        pipeline: { getBatchIterator: getIterator, getInspectionIterator },
        topics,
        names: pending,
        start,
        end,
        signal: activeController.signal,
        onProgress: (count) => {
          setProgress(`${count.toLocaleString()} messages · ${pending.length} topics`);
        },
        onResult: (results) => {
          // A part finished after the abort is saved already, and restored for its alignment
          if (activeController.signal.aborted) {
            return;
          }
          useScans.setState((state) => ({
            key: scanKey,
            inspections: new Map([...(state.key === scanKey ? state.inspections : []), ...results]),
            restoredAt: state.key === scanKey ? state.restoredAt : undefined,
          }));
        },
        cacheKey,
        reuseCached: !again,
      });
      if (again) {
        useScans.setState((state) => (state.key === scanKey ? { restoredAt: undefined } : {}));
      }
    } catch (err) {
      if (!activeController.signal.aborted) {
        setError(toError(err).message);
      }
    } finally {
      if (controller.current === activeController) {
        controller.current = undefined;
        setScanning(undefined);
      }
    }
  };

  const seekTo = (time: Time) => {
    pause?.();
    seek?.(time);
  };

  if (!start || !end) {
    return (
      <>
        <PanelToolbar />
        <EmptyState>Open a recording to inspect its topics and timing.</EmptyState>
      </>
    );
  }

  return (
    <>
      <PanelToolbar />
      <div className={classes.root}>
        <header className={classes.heading}>
          <Typography variant="subtitle1" noWrap title={name}>
            {displayName}
          </Typography>
          <div className={classes.actions}>
            <span
              className={classes.status}
              title={
                restoredAt != undefined
                  ? `Results kept from a scan on ${new Date(restoredAt).toLocaleString()}`
                  : undefined
              }
            >
              {scanning
                ? "Scanning…"
                : isRecording
                  ? `${inspections.size}/${topics.length} scanned`
                  : "Live source"}
              {!scanning &&
                restoredAt != undefined &&
                ` · earlier scan, ${new Date(restoredAt).toLocaleDateString()}`}
            </span>
            {restoredAt != undefined && (
              <Button
                disabled={scanning != undefined || filtered.length === 0}
                onClick={() =>
                  void scan(
                    filtered.map((topic) => topic.name),
                    { again: true },
                  )
                }
              >
                Scan again
              </Button>
            )}
            {scanning ? (
              <Button variant="outlined" onClick={() => controller.current?.abort()}>
                Cancel scan
              </Button>
            ) : (
              <Button
                variant="contained"
                startIcon={<SearchIcon />}
                disabled={
                  !isRecording ||
                  filtered.length === 0 ||
                  filtered.every((topic) => inspections.has(topic.name))
                }
                onClick={() => void scan(filtered.map((topic) => topic.name))}
              >
                Scan {filtered.length} {filtered.length === 1 ? "topic" : "topics"}
              </Button>
            )}
          </div>
          {scanning && <LinearProgress className={classes.progress} />}
        </header>
        <SourceSummary
          rows={[
            ...(sourceName && sourceName !== displayName
              ? [{ label: "Source", value: sourceName, wide: true }]
              : []),
            timeRow("Start", start, { ago: true }),
            ...(isRecording ? [timeRow("End", end)] : []),
            {
              label: "Duration",
              value: formatDuration(subtract(end, start)),
              copy: formatTimeRaw(subtract(end, start)),
            },
            {
              label: isRecording ? "Messages" : "Observed",
              value: allCountsKnown ? total.toLocaleString() : `${total.toLocaleString()} known`,
              detail:
                durationSeconds > 0
                  ? `${(total / durationSeconds).toLocaleString(undefined, { maximumFractionDigits: 1 })}/s`
                  : undefined,
              copy: String(total),
            },
            {
              label: "Topics",
              value: topics.length.toLocaleString(),
              detail: `${schemas.length} ${schemas.length === 1 ? "schema" : "schemas"}${channelCount > 0 ? ` · ${channelCount} channels` : ""}`,
              copy: String(topics.length),
            },
            ...(fileBytes != undefined
              ? [
                  {
                    label: "Size",
                    value: formatByteSize(fileBytes),
                    detail:
                      durationSeconds > 0
                        ? `${(((fileBytes / durationSeconds) * 3600) / 1e9).toFixed(2)} GB/h`
                        : undefined,
                    copy: String(fileBytes),
                  },
                ]
              : []),
          ]}
        />
        <SourceActions comparing={comparing} />
        {!isRecording && (
          <Alert severity="info">
            Live source: counts are observed messages. Recording scans
            {capabilities.includes(PLAYER_CAPABILITIES.liveHistory)
              ? " are unavailable; seeking is limited to the recent history kept while connected."
              : " and seeking are unavailable."}
          </Alert>
        )}
        {error && (
          <Alert
            severity="error"
            onClose={() => {
              setError(undefined);
            }}
          >
            {error} Completed topics are retained; retry the scan to try again.
          </Alert>
        )}
        <section className={classes.overview} aria-label="Recording activity">
          <div className={classes.chartHeading}>
            <button
              type="button"
              className={classes.chartTitle}
              aria-expanded={showActivity}
              onClick={() => {
                saveConfig({ showActivity: !showActivity });
              }}
            >
              {showActivity ? (
                <KeyboardArrowDownIcon fontSize="small" />
              ) : (
                <KeyboardArrowRightIcon fontSize="small" />
              )}
              Message activity
            </button>
            {/* What a scan reports goes in the place of the hint, so that starting one moves nothing */}
            <Typography variant="caption" color="textSecondary" role="status">
              {scanning
                ? `Scanning ${scanning} · ${progress}`
                : inspections.size > 0
                  ? `${measuredCount.toLocaleString()} measured messages · ${inspections.size}/${topics.length} topics`
                  : "Scan a topic or the full recording to see its activity"}
            </Typography>
          </div>
          {/* Before a scan it is empty, so that the results push nothing down */}
          {showActivity && isRecording && (
            <ActivityChart
              label="Recording"
              buckets={aggregate}
              start={start}
              end={end}
              variant="overview"
              onSeek={seek ? seekTo : undefined}
            />
          )}
        </section>
        <Tabs
          className={classes.tabs}
          value={tab}
          onChange={(_event, value: string) => {
            saveConfig({ tab: value });
          }}
          aria-label="Recording information"
          variant="scrollable"
        >
          <Tab value="topics" label="Topics & timing" />
          {comparing && <Tab value="compare" label={t("compareTab", { count: files.length })} />}
          <Tab value="files" label="File" />
          <Tab value="channels" label={`Channels (${channelCount})`} />
          <Tab value="schemas" label={`Schemas (${schemas.length})`} />
          <Tab value="metadata" label={`Metadata (${metadata.length})`} />
        </Tabs>
        {tab === "topics" && (
          <>
            <div className={classes.controls}>
              <TextField
                className={classes.search}
                size="small"
                placeholder="Search topics or schemas…"
                slotProps={{
                  htmlInput: { "aria-label": "Search topics or schemas" },
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <SearchIcon fontSize="small" />
                      </InputAdornment>
                    ),
                  },
                }}
                value={query}
                onChange={(event) => {
                  saveConfig({ query: event.target.value });
                }}
              />
              <div className={classes.actions}>
                <ToggleButtonGroup
                  size="small"
                  exclusive
                  value={tree ? "tree" : "flat"}
                  onChange={(_event, value: string | null) => {
                    if (value) {
                      saveConfig({ tree: value === "tree" });
                    }
                  }}
                  aria-label="Topic view"
                >
                  <ToggleButton value="flat">List</ToggleButton>
                  <ToggleButton value="tree">Tree</ToggleButton>
                </ToggleButtonGroup>
                <TextField
                  select
                  size="small"
                  value={sort}
                  slotProps={{
                    select: { SelectDisplayProps: { "aria-label": "Sort by" } },
                  }}
                  onChange={(event) => {
                    saveConfig({
                      sort: event.target.value as SortKey,
                      ascending: event.target.value === "topic" || event.target.value === "schema",
                    });
                  }}
                >
                  <MenuItem value="topic">Topic name</MenuItem>
                  <MenuItem value="schema">Schema</MenuItem>
                  <MenuItem value="messages">Messages</MenuItem>
                  <MenuItem value="rate">Frequency</MenuItem>
                  <MenuItem value="median">Median frequency</MenuItem>
                  <MenuItem value="jitter">Timing jitter</MenuItem>
                  <MenuItem value="size">Size</MenuItem>
                  <MenuItem value="throughput">Bytes / second</MenuItem>
                  <MenuItem value="average">Bytes / message</MenuItem>
                  <MenuItem value="interval">Largest interval</MenuItem>
                </TextField>
                <PanelIconButton
                  button={SOURCE_INFO_BUTTONS.sortDirection}
                  onClick={() => {
                    saveConfig({ ascending: !ascending });
                  }}
                >
                  {ascending ? (
                    <ArrowUpwardIcon fontSize="small" />
                  ) : (
                    <ArrowDownwardIcon fontSize="small" />
                  )}
                </PanelIconButton>
                <TextField
                  select
                  size="small"
                  slotProps={{
                    select: {
                      SelectDisplayProps: { "aria-label": "Rate basis" },
                    },
                  }}
                  value={rateBasis}
                  onChange={(event) => {
                    saveConfig({ rateBasis: event.target.value });
                  }}
                >
                  <MenuItem value="recording">Recording span</MenuItem>
                  <MenuItem value="active">Active span</MenuItem>
                  <MenuItem value="median">Median interval rate</MenuItem>
                </TextField>
              </div>
            </div>
            <div className={classes.tableFrame}>
              <div className={classes.tableScroller}>
                <table className={classes.table}>
                  <thead>
                    <tr>
                      {sortHeading("topic", "Topic / schema")}
                      {sortHeading("messages", "Messages")}
                      {sortHeading("rate", "Hz")}
                      <th>Activity across recording</th>
                      {sortHeading(
                        "size",
                        estimatedSizes || inspections.size === 0 ? "Size" : "Payload",
                      )}
                      {sortHeading("interval", "Largest interval")}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      if (row.kind === "namespace") {
                        const totals = namespaceTotals(row.topics, inspections, countFor);
                        return (
                          <tr className={classes.namespace} key={`namespace:${row.path}`}>
                            <td style={{ paddingLeft: 12 + row.depth * 16 }}>
                              <button
                                aria-expanded={!collapsed.has(row.path)}
                                onClick={() => {
                                  saveConfig({ collapsed: _.xor(config.collapsed, [row.path]) });
                                }}
                              >
                                {collapsed.has(row.path) ? (
                                  <KeyboardArrowRightIcon fontSize="small" />
                                ) : (
                                  <KeyboardArrowDownIcon fontSize="small" />
                                )}
                                <TopicName name={row.path} />{" "}
                                <Typography variant="caption" color="textSecondary">
                                  {row.count} {row.count === 1 ? "topic" : "topics"}
                                </Typography>
                              </button>
                            </td>
                            <td className={classes.numeric}>
                              {totals.count?.toLocaleString() ?? "—"}
                            </td>
                            <td
                              className={classes.numeric}
                              title="Combined message rate over the full recording span"
                            >
                              {totals.count != undefined && durationSeconds > 0
                                ? `${(totals.count / durationSeconds).toFixed(2)} Hz`
                                : "—"}
                            </td>
                            <td>
                              {totals.scanned > 0 ? (
                                <ActivityChart
                                  buckets={totals.buckets}
                                  start={start}
                                  end={end}
                                  onSeek={seek ? seekTo : undefined}
                                  label={`${row.path} (scanned topics)`}
                                />
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className={classes.numeric}>
                              {totals.scanned > 0 ? (
                                <>
                                  {totals.estimatedBytes ? "≈ " : ""}
                                  {formatByteSize(totals.bytes)}
                                  {byteShare(totals.bytes)}
                                  <Typography
                                    variant="caption"
                                    color="textSecondary"
                                    style={{ display: "block" }}
                                  >
                                    {totals.complete && durationSeconds > 0
                                      ? `${(((totals.bytes / durationSeconds) * 3600) / 1e9).toFixed(3)} GB/h`
                                      : `${totals.scanned}/${row.count} topics scanned`}
                                  </Typography>
                                </>
                              ) : (
                                "Scan to measure"
                              )}
                            </td>
                            <td>—</td>
                          </tr>
                        );
                      }
                      const topic = row.topic;
                      const data = inspections.get(topic.name);
                      const count = countFor(topic);
                      const rate = rateFor(topic);
                      const channels = files.flatMap((file, fileIndex) =>
                        file.channels
                          .filter(
                            (channel) => channel.topic === (topic.aliasedFromName ?? topic.name),
                          )
                          .map((channel) => ({ ...channel, fileIndex })),
                      );
                      const qos = channels.flatMap((channel) =>
                        parseQosProfiles(channel.metadata.offered_qos_profiles),
                      );
                      const qosConflicts = conflictingPolicies(qos)
                        .map((key) => QOS_LABELS[key].toLowerCase())
                        .join(", ");
                      return (
                        <Fragment key={topic.name}>
                          <tr
                            data-selected={selected === topic.name}
                            onContextMenu={(event) => {
                              event.preventDefault();
                              setTopicMenu({
                                topic,
                                position: { left: event.clientX, top: event.clientY },
                              });
                            }}
                          >
                            <td
                              className={classes.topic}
                              style={{ paddingLeft: 12 + row.depth * 16 }}
                            >
                              <div>
                                <button
                                  className={classes.topicButton}
                                  onClick={() => {
                                    setSelected(selected === topic.name ? undefined : topic.name);
                                  }}
                                  aria-expanded={selected === topic.name}
                                >
                                  <TopicName name={topic.name} />
                                </button>
                                <CopyButton
                                  size="small"
                                  iconSize="small"
                                  className={classes.topicCopy}
                                  title={copyTopicTitle}
                                  getText={() => topic.name}
                                />
                                {/* The context menu's actions, for touch, which has no right-click */}
                                <PanelIconButton
                                  button={SOURCE_INFO_BUTTONS.topicActions}
                                  className={classes.topicCopy}
                                  onClick={(event) => {
                                    const rect = event.currentTarget.getBoundingClientRect();
                                    setTopicMenu({
                                      topic,
                                      position: { left: rect.left, top: rect.bottom },
                                    });
                                  }}
                                />
                              </div>
                              <span className={classes.schemaLabel}>
                                {topic.schemaName ?? "No schema"}
                                {channels.length > 0
                                  ? ` · ${[...new Set(channels.map((channel) => channel.messageEncoding))].join(", ")}`
                                  : ""}
                              </span>
                              {topic.aliasedFromName && (
                                <span className={classes.schemaLabel}>
                                  from <TopicName name={topic.aliasedFromName} />
                                </span>
                              )}
                              {qos[0] && (
                                <span
                                  className={cx(classes.schemaLabel, {
                                    [classes.qosWarning]: qosConflicts !== "",
                                  })}
                                  title={
                                    qosConflicts !== ""
                                      ? `Publishers offer different ${qosConflicts}. A single subscription cannot match all of them.`
                                      : "Offered QoS"
                                  }
                                >
                                  {qosConflicts !== "" ? (
                                    <>
                                      <WarningIcon className={classes.qosIcon} />
                                      Mixed QoS: {qosConflicts}
                                    </>
                                  ) : (
                                    `${qos[0].reliability} · ${qos[0].durability} · ${qos[0].history}`
                                  )}
                                  {qos.length > 1 ? ` · ${qos.length} publishers` : ""}
                                </span>
                              )}
                            </td>
                            <td className={cx(classes.numeric, classes.count)}>
                              {count?.toLocaleString() ?? "—"}
                              {count != undefined && total > 0 && (
                                <div
                                  className={classes.share}
                                  title={`${((100 * count) / total).toFixed(1)}% of all messages`}
                                >
                                  <div style={{ width: `${(100 * count) / total}%` }} />
                                </div>
                              )}
                            </td>
                            <td
                              className={cx(classes.numeric, classes.rate, {
                                [classes.stale]:
                                  !isRecording &&
                                  rateBasis === "recording" &&
                                  liveRates.get(topic.name)?.stale === true,
                              })}
                              title={
                                !isRecording && rateBasis === "recording"
                                  ? `Messages in the last ${LIVE_RATE_WINDOW_MS / 1000} s; 0 Hz once the publisher stops`
                                  : rateBasis === "median"
                                    ? "Median of positive inter-message interval frequencies; ≈ marks a sampled estimate"
                                    : rateBasis === "active"
                                      ? "(count − 1) / (last − first)"
                                      : "count / full recording duration"
                              }
                            >
                              {rate != undefined
                                ? `${rateBasis === "median" && data?.timing?.medianEstimated === true ? "≈ " : ""}${rate.toFixed(2)} Hz`
                                : "—"}
                              {rateBasis !== "median" && data?.timing?.medianHz != undefined && (
                                <Typography
                                  variant="caption"
                                  color="textSecondary"
                                  style={{ display: "block" }}
                                >
                                  {data.timing.medianEstimated ? "≈ " : ""}
                                  {data.timing.medianHz.toFixed(2)} Hz median
                                </Typography>
                              )}
                            </td>
                            <td>
                              {data ? (
                                <ActivityChart
                                  buckets={data.buckets}
                                  start={start}
                                  end={end}
                                  label={topic.name}
                                  onSeek={seek ? seekTo : undefined}
                                />
                              ) : (
                                <div className={classes.unknown}>Scan to reveal activity</div>
                              )}
                            </td>
                            <td
                              className={cx(classes.numeric, classes.size)}
                              title={
                                data?.estimatedBytes === true
                                  ? "Estimated decoded message memory; serialized size unavailable"
                                  : "Exact uncompressed serialized message payload"
                              }
                            >
                              {data
                                ? `${data.estimatedBytes ? "≈ " : ""}${formatByteSize(data.bytes)}`
                                : "—"}
                              {data && byteShare(data.bytes)}
                              {data && (
                                <span className={classes.schemaLabel}>
                                  {sort === "average" && data.count > 0
                                    ? `${formatByteSize(data.bytes / data.count)}/msg`
                                    : durationSeconds > 0
                                      ? `${formatByteSize(data.bytes / durationSeconds)}/s`
                                      : "—"}
                                </span>
                              )}
                            </td>
                            <td>
                              {data?.largestIntervals[0] ? (
                                <button
                                  className={classes.interval}
                                  disabled={!seek}
                                  title="Seek to the beginning of this interval; this does not imply lost messages"
                                  onClick={() => {
                                    seekTo(data.largestIntervals[0]!.start);
                                  }}
                                >
                                  {(Number(data.largestIntervals[0].nanoseconds) / 1e9).toFixed(3)}{" "}
                                  s
                                </button>
                              ) : (
                                "—"
                              )}
                              {data?.timing && (
                                <Typography
                                  variant="caption"
                                  color="textSecondary"
                                  style={{ display: "block" }}
                                >
                                  {(data.timing.jitterNs / 1e6).toFixed(3)} ms jitter
                                </Typography>
                              )}
                            </td>
                          </tr>
                          {selected === topic.name && (
                            <tr>
                              <td colSpan={6}>
                                <div className={classes.heading}>
                                  <div>
                                    <Typography variant="subtitle2">
                                      <TopicName name={topic.name} />
                                    </Typography>
                                    <Typography variant="caption" color="textSecondary">
                                      Topic details · times relative to recording start
                                    </Typography>
                                  </div>
                                  <div className={classes.actions}>
                                    {!data && (
                                      <Button
                                        size="small"
                                        disabled={!isRecording || scanning != undefined}
                                        onClick={() => void scan([topic.name])}
                                      >
                                        Scan this topic
                                      </Button>
                                    )}
                                    <Button
                                      size="small"
                                      onClick={() => {
                                        setSelected(undefined);
                                      }}
                                    >
                                      Close details
                                    </Button>
                                  </div>
                                </div>
                                {data && (
                                  <div className={classes.detailMetrics}>
                                    {[
                                      [
                                        "First message",
                                        data.first ? `+${offset(data.first, start)}` : "none",
                                      ],
                                      [
                                        "Last message",
                                        data.last ? `+${offset(data.last, start)}` : "none",
                                      ],
                                      [
                                        "Average message",
                                        data.count > 0
                                          ? `${data.estimatedBytes ? "≈ " : ""}${formatByteSize(data.bytes / data.count)}`
                                          : "—",
                                      ],
                                      [
                                        "Storage rate",
                                        durationSeconds > 0
                                          ? `${data.estimatedBytes ? "≈ " : ""}${(((data.bytes / durationSeconds) * 3600) / 1e9).toFixed(3)} GB/h`
                                          : "—",
                                      ],
                                      [
                                        "Median frequency",
                                        data.timing?.medianHz != undefined
                                          ? `${data.timing.medianEstimated ? "≈ " : ""}${data.timing.medianHz.toFixed(2)} Hz`
                                          : "—",
                                      ],
                                      [
                                        "Frequency range",
                                        data.timing?.minimumHz != undefined &&
                                        data.timing.maximumHz != undefined
                                          ? `${data.timing.minimumHz.toFixed(2)}–${data.timing.maximumHz.toFixed(2)} Hz`
                                          : "—",
                                      ],
                                      [
                                        "Timing jitter (σ)",
                                        data.timing
                                          ? `${(data.timing.jitterNs / 1e6).toFixed(3)} ms`
                                          : "—",
                                      ],
                                      [
                                        "Duplicate timestamps",
                                        data.timing?.duplicateTimestamps.toLocaleString() ?? "—",
                                      ],
                                    ].map(([label, value]) => (
                                      <div key={label}>
                                        <Typography variant="caption" color="textSecondary">
                                          {label}
                                        </Typography>
                                        <Typography variant="h6">{value}</Typography>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {data && (
                                  <GapList
                                    data={data}
                                    start={start}
                                    onSeek={seek ? seekTo : undefined}
                                  />
                                )}
                                {qos.length > 0 && (
                                  <>
                                    <Typography
                                      variant="caption"
                                      color="textSecondary"
                                      className={classes.subheading}
                                      component="div"
                                    >
                                      Offered QoS
                                    </Typography>
                                    <QosTable profiles={qos} />
                                  </>
                                )}
                                {topic.schemaName && (
                                  <SchemaFields
                                    schemaName={topic.schemaName}
                                    datatypes={datatypes}
                                  />
                                )}
                                {channels.map((channel) => (
                                  <details
                                    className={classes.details}
                                    key={`${channel.fileIndex}:${channel.id}`}
                                  >
                                    <summary>
                                      Channel {channel.id} · {channel.messageEncoding} /{" "}
                                      {channel.schemaEncoding ?? "no schema"}
                                      {files.length > 1 ? ` · file ${channel.fileIndex + 1}` : ""}
                                    </summary>
                                    <KeyValueTable values={channel.metadata} />
                                  </details>
                                ))}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            {filtered.length === 0 && (
              <Typography color="textSecondary" className={classes.emptyNote}>
                No topics match your search.
              </Typography>
            )}
            <div className={classes.footer}>
              <span>
                {filtered.length} of {topics.length} topics
              </span>
              <InfoTooltip
                title={`Each activity bar covers ${durationSeconds > 0 ? (durationSeconds / BUCKET_COUNT).toFixed(2) : "0"} seconds. Largest interval is the time between consecutive messages. Timing jitter is the population standard deviation of all intervals, including duplicate timestamps. Frequency range and median exclude zero intervals. Median uses up to 8,192 sampled intervals; ≈ marks sampled medians or estimated sizes. Namespace totals cover matching descendants; namespace Hz uses the full recording span.`}
              >
                About these metrics ⓘ
              </InfoTooltip>
            </div>
          </>
        )}
        {tab === "compare" && comparing && (
          <CompareView files={files} topicStats={topicStats} inspections={inspections} />
        )}
        {tab === "files" && <ContainerDetails files={files} />}
        {tab === "channels" && (
          <>
            <div className={classes.controls}>
              <TextField
                size="small"
                className={classes.search}
                label="Filter channels"
                value={query}
                onChange={(event) => {
                  saveConfig({ query: event.target.value });
                }}
              />
            </div>
            {files.flatMap((file, fileIndex) =>
              file.channels
                .filter((channel) =>
                  `${channel.id} ${channel.topic} ${channel.schemaName ?? ""} ${channel.messageEncoding}`
                    .toLowerCase()
                    .includes(query.toLowerCase()),
                )
                .map((channel) => (
                  <details className={classes.details} key={`${fileIndex}:${channel.id}`}>
                    <summary>
                      <TopicName name={channel.topic} />{" "}
                      <Typography component="span" variant="caption" color="textSecondary">
                        {" "}
                        · channel {channel.id}
                        {files.length > 1 ? ` · file ${fileIndex + 1}` : ""} ·{" "}
                        {channel.messageEncoding}
                      </Typography>
                    </summary>
                    <KeyValueTable
                      values={{
                        Schema: channel.schemaName ?? "None",
                        "Schema encoding": channel.schemaEncoding ?? "None",
                        "Message encoding": channel.messageEncoding,
                      }}
                    />
                    {Object.keys(channel.metadata).length > 0 && (
                      <>
                        <Typography variant="caption" color="textSecondary">
                          Channel metadata
                        </Typography>
                        <KeyValueTable values={channel.metadata} />
                      </>
                    )}
                  </details>
                )),
            )}
            {channelCount === 0 && (
              <Typography color="textSecondary" className={classes.emptyNoteY}>
                Channel details are available for indexed MCAP files.
              </Typography>
            )}
          </>
        )}
        {tab === "schemas" && (
          <Stack gap={1} paddingY={2}>
            {schemas.map((schema) => (
              <details className={classes.details} key={schema}>
                <summary>
                  {schema}{" "}
                  <Typography component="span" variant="caption" color="textSecondary">
                    {" "}
                    · {datatypes.get(schema)?.definitions.length ?? "—"} fields
                  </Typography>
                </summary>
                <SchemaFields schemaName={schema} datatypes={datatypes} />
              </details>
            ))}
            {schemas.length === 0 && <Typography>No schemas available.</Typography>}
          </Stack>
        )}
        {tab === "metadata" && (
          <Stack gap={1} paddingY={2}>
            {metadata.map((entry, index) => (
              <section className={classes.details} key={index}>
                <div className={classes.chartHeading}>
                  <Typography variant="subtitle2">{entry.name}</Typography>
                  <Chip
                    label={`${Object.keys(entry.metadata).length} properties`}
                    size="small"
                    variant="outlined"
                  />
                </div>
                <KeyValueTable values={entry.metadata} />
              </section>
            ))}
            {metadata.length === 0 && (
              <Typography color="textSecondary">No recording metadata available.</Typography>
            )}
          </Stack>
        )}
      </div>
      {topicMenu && (
        <ContextMenu
          // A new right-click opens a fresh menu, not the old one with new props
          key={`${topicMenu.position.left},${topicMenu.position.top}`}
          anchorPosition={topicMenu.position}
          messagePaths={[
            {
              path: quoteTopicNameIfNeeded(topicMenu.topic.name),
              rootSchemaName: topicMenu.topic.schemaName,
              isTopic: true,
              isLeaf: false,
              topicName: topicMenu.topic.name,
            },
          ]}
          onClose={() => {
            setTopicMenu(undefined);
          }}
        />
      )}
    </>
  );
}

function SourceInfo(props: {
  config: SourceInfoConfig;
  saveConfig: SaveConfig<SourceInfoConfig>;
}): React.JSX.Element {
  const playerId = useMessagePipeline(selectPlayerId);
  return <RecordingInspector key={playerId} {...props} />;
}
SourceInfo.panelType = "SourceInfo";
SourceInfo.defaultConfig = {};
export default Panel(SourceInfo);
