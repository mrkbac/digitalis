// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { subtract } from "@foxglove/rostime";
import { useVirtualizer } from "@tanstack/react-virtual";
import cx from "clsx";
import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { formatByteSize } from "@digitalis/den/format";
import { Popover } from "@digitalis/suite-base/components/BackClosable";
import Stack from "@digitalis/suite-base/components/Stack";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";
import { useBackCloses, useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import {
  Alert,
  Button,
  ButtonBase,
  Chip,
  IconButton,
  LinearProgress,
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Select,
  TableSortLabel,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@digitalis/suite-base/ui";
import { formatDurationCompact, formatShort } from "@digitalis/suite-base/util/formatTime";
import { formatTimeAgo } from "@digitalis/suite-base/util/recentSources";
import { ExpandMoreIcon, FolderOpenIcon, SyncIcon } from "@digitalis/theme/src/icons";

import { AnimatedThumbnail } from "./AnimatedThumbnail";
import { CardRows } from "./CardRows";
import classes from "./Catalog.module.css";
import { CatalogEvents, formatCatalogTime } from "./CatalogEvents";
import { CatalogMomentResults, hasPictureText } from "./CatalogMomentResults";
import { QuickFilters } from "./QuickFilters";
import { RecordingDetails } from "./RecordingDetails";
import {
  RecordingThumbnail,
  formatStart,
  lengthCaption,
  recordingCaption,
} from "./RecordingThumbnail";
import { useRegisterAgentCatalog } from "./agentCatalogs";
import {
  CatalogSection,
  GROUP_SECTIONS,
  groupName,
  machineLabels,
  timelineBar,
  timelineRange,
  TimelineClock,
} from "./catalogViews";
import {
  CatalogSort,
  DEFAULT_CATALOG_SORT,
  SortKey,
  filterRecordings,
  sortRecordings,
  wallStart,
} from "./search";
import { Bounds, boundsIntersect, pickTrack, trackBounds } from "./track";
import { CatalogBackend, CatalogRecording } from "./types";
import { useRecordingDetails } from "./useRecordingDetails";

// MapLibre is large; load it only when the map is shown.
const CatalogMap = lazy(async () => await import("./CatalogMap"));

const ROW_HEIGHT = 52;
const PHONE_ROW_HEIGHT = 68;
const NARROW_LIST_WIDTH = 900;
// Below this width (a phone) even the compact columns leave no room for names: rows stack instead.
const STACKED_LIST_WIDTH = 640;

type Props = {
  folder: CatalogBackend;
  /** Search query, see `filterRecordings`. */
  query: string;
  /** When each file name was last opened, from the recent sources. */
  lastOpenedByName: ReadonlyMap<string, number>;
  /** Shows quick filter chips that edit the query. */
  onQueryChange?: (query: string) => void;
  /** Set by a page that shows the view switch itself; otherwise the catalog shows its own. */
  view?: "list" | "grid" | "map";
  /** The first view of the catalog's own switch. */
  initialView?: "list" | "grid" | "map";
  sections?: boolean;
  /** Set by a page that needs the table's order; otherwise the catalog keeps its own. */
  sort?: CatalogSort;
  onSortChange?: (sort: CatalogSort) => void;
  /** In a narrow window: more about the catalog beside the count, and more buttons in its options. */
  info?: string;
  extraOptions?: React.ReactNode;
};

/** Every recording of a catalog: a local folder, live recordings or a catalog URL. */
export default function Catalog({
  folder,
  query,
  lastOpenedByName,
  onQueryChange,
  view: viewProp,
  initialView = "list",
  sections = true,
  sort: sortProp,
  onSortChange,
  info,
  extraOptions,
}: Props): React.JSX.Element {
  const { t, i18n } = useTranslation("catalog");
  const { timeZone } = useAppTimeFormat();
  const { recordings, progress, error, open } = folder;
  useRegisterAgentCatalog(folder);

  const [selectedId, setSelectedId] = useState<string>();
  const [optionsAnchor, setOptionsAnchor] = useState<HTMLElement>();
  const [dragging, setDragging] = useState(false);
  const [localView, setView] = useState<"list" | "grid" | "map">(initialView);
  const [section, setSection] = useState<CatalogSection>("recordings");
  const [group, setGroup] = useState<string>();
  const [clock, setClock] = useState<TimelineClock>("wall");
  const view = section === "recordings" ? (viewProp ?? localView) : "list";
  const groupSection = GROUP_SECTIONS.find((value) => value === section);
  const browsingGroups = groupSection != undefined && group == undefined;
  const showList = view === "list" && !browsingGroups && section !== "events";
  const [gpsTopic, setGpsTopic] = useState<string>();
  const [area, setArea] = useState<Bounds>();
  const [localSort, setLocalSort] = useState(DEFAULT_CATALOG_SORT);
  const sort = sortProp ?? localSort;
  const setSort = onSortChange ?? setLocalSort;
  const scrollRef = useRef<HTMLDivElement>(null);

  const inArea = useMemo(
    () =>
      !area || section !== "recordings"
        ? recordings
        : recordings.filter((r) => {
            const bounds = trackBounds(pickTrack(r.tracks, gpsTopic)?.points ?? []);
            return bounds != undefined && boundsIntersect(bounds, area);
          }),
    [recordings, area, section, gpsTopic],
  );
  const shown = useMemo(() => {
    const matching = filterRecordings(inArea, browsingGroups ? "" : query, timeZone).filter(
      (r) => !groupSection || group == undefined || groupName(r, groupSection) === group,
    );
    return sortRecordings(matching, sort);
  }, [inArea, query, sort, group, groupSection, browsingGroups, timeZone]);

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    if (groupSection) {
      for (const recording of shown) {
        const name = groupName(recording, groupSection);
        if (name?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) === true) {
          counts.set(name, (counts.get(name) ?? 0) + 1);
        }
      }
    }
    return [...counts].sort(([a], [b]) => a.localeCompare(b, i18n.language));
  }, [shown, groupSection, query, i18n.language]);

  const absoluteRange = useMemo(
    () => (section === "timeline" ? timelineRange(shown, "wall") : undefined),
    [section, shown],
  );
  const relativeRange = useMemo(
    () => (section === "timeline" ? timelineRange(shown, "relative") : undefined),
    [section, shown],
  );
  const range =
    clock === "relative" ? (relativeRange ?? absoluteRange) : (absoluteRange ?? relativeRange);
  const timelineRows = useMemo(
    () =>
      section === "timeline" ? shown.filter((r) => timelineBar(r, range) != undefined) : shown,
    [section, shown, range],
  );

  const gpsTopics = useMemo(
    () =>
      [...new Set(recordings.flatMap((r) => r.tracks?.map((track) => track.topic) ?? []))].sort(),
    [recordings],
  );

  const machines = useMemo(
    () => machineLabels(recordings.flatMap((r) => (r.machine != undefined ? [r.machine] : []))),
    [recordings],
  );
  // A live recording is named by its machine
  const isLive = (r: CatalogRecording) => r.machine != undefined && r.name === r.machine;
  const titleOf = (r: CatalogRecording) => (isLive(r) ? machines.get(r.name) : undefined) ?? r.name;

  const selected = useRecordingDetails(recordings.find((r) => r.id === selectedId));
  const { loadPreview } = folder;
  const loadSelectedPreview = useMemo(
    () =>
      selected?.source.type === "local-file" || selected?.previews != undefined
        ? async (topic: string) => await loadPreview(selected, topic)
        : undefined,
    [loadPreview, selected],
  );
  const narrowWindow = useNarrowWindow();
  if (!narrowWindow && optionsAnchor != undefined) {
    setOptionsAnchor(undefined);
  }
  // Below this width the full set of columns squeezes names to nothing.
  const [narrow, setNarrow] = useState(narrowWindow);
  const [stacked, setStacked] = useState(narrowWindow);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? Infinity;
      setNarrow(width < NARROW_LIST_WIDTH);
      setStacked(width < STACKED_LIST_WIDTH);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [showList, folder.name]);
  const compact = selected != undefined || narrow;
  const detailsOnly = selected != undefined && narrowWindow;
  // There the details are a page of their own: Back returns to the results.
  useBackCloses({
    open: detailsOnly,
    onClose: () => {
      setSelectedId(undefined);
    },
  });
  // The details hide the results there: searching goes back to them.
  const [detailsQuery, setDetailsQuery] = useState(query);
  if (query !== detailsQuery) {
    setDetailsQuery(query);
    if (detailsOnly) {
      setSelectedId(undefined);
    }
  }
  const topicTerm = /(?:^|\s)topic:(\S+)/i.exec(query)?.[1];

  // Elsewhere, rows keep their height as selecting one stacks them: they'd move under the pointer
  const phoneRows = stacked && narrowWindow;
  const rowHeight = phoneRows && section !== "timeline" ? PHONE_ROW_HEIGHT : ROW_HEIGHT;
  const virtualizer = useVirtualizer({
    count: timelineRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
  });
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [virtualizer, rowHeight]);

  const sortLabel = (key: SortKey, label: string) => (
    <TableSortLabel
      className={key === "name" || key === "start" ? undefined : classes.numeric}
      active={sort.key === key}
      direction={sort.key === key && sort.desc ? "desc" : "asc"}
      onClick={() => {
        setSort({ key, desc: sort.key === key ? !sort.desc : key !== "name" });
      }}
    >
      {label}
    </TableSortLabel>
  );

  // A browser may show a folder picker yet refuse to read what was picked; offer the classic
  // upload picker, which reads the files directly.
  const errorAlert = error && (
    <Alert
      severity={folder.pickerClosed === true ? "info" : "error"}
      action={
        folder.accessDenied === true || folder.pickerClosed === true ? (
          <Button color="inherit" size="small" onClick={folder.pickFolderWithInput}>
            {t("useUploadPicker")}
          </Button>
        ) : undefined
      }
    >
      {folder.accessDenied === true
        ? t("folderAccessDenied")
        : folder.pickerClosed === true
          ? t("folderPickerClosed")
          : error}
    </Alert>
  );

  // Dropping a folder opens it, also where the browser can't show a folder picker.
  const dropProps = {
    onDragOver: (event: React.DragEvent) => {
      if (!folder.dropFolder) {
        return;
      }
      if ([...event.dataTransfer.items].some((item) => item.kind === "file")) {
        event.preventDefault();
        event.stopPropagation();
        setDragging(true);
      }
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        setDragging(false);
      }
    },
    onDrop: (event: React.DragEvent) => {
      setDragging(false);
      // Only a folder is ours; dropped files go on to open as a data source.
      if (folder.dropFolder?.(event.dataTransfer) === true) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };

  if (folder.name == undefined) {
    return (
      <Stack
        className={cx(classes.dropZone, classes.dropTarget, dragging && classes.dragging)}
        {...dropProps}
      >
        <Stack className={classes.empty}>
          <FolderOpenIcon className={classes.emptyIcon} />
          <Typography variant="h5">{t("emptyTitle")}</Typography>
          <Typography variant="body2" color="textSecondary">
            {t("emptyDescription")}
          </Typography>
          <Stack direction="row" gap={1}>
            <Button variant="outlined" onClick={() => void folder.pickFolder?.()}>
              {t("openFolder")}
            </Button>
            {folder.lastFolder && (
              <Button variant="outlined" onClick={() => void folder.reopenLastFolder?.()}>
                {t("reopenFolder", { name: folder.lastFolder.name })}
              </Button>
            )}
          </Stack>
          {errorAlert}
        </Stack>
      </Stack>
    );
  }

  const countText =
    query.trim() === "" && !area
      ? t("recordingCount", { count: recordings.length })
      : t("shownCount", { shown: shown.length, total: recordings.length });
  // Beside found pictures, "nothing matches" would be wrong
  const searchesPictures =
    folder.searchMoments != undefined &&
    section === "recordings" &&
    hasPictureText(query, timeZone);
  const noMatchesText = searchesPictures ? t("noNameMatches") : t("noMatches");
  const canRescan = progress == undefined && folder.rescan != undefined;
  const closeOptions = () => {
    setOptionsAnchor(undefined);
  };
  const selectSection = (value: CatalogSection) => {
    setSection(value);
    setGroup(undefined);
    setSelectedId(undefined);
  };

  const folderButton = folder.pickFolder && (
    <Tooltip title={t("changeFolder")}>
      <Button
        size="small"
        color="inherit"
        // Speech input finds a button by the text it shows
        aria-label={`${folder.name}, ${t("changeFolder")}`}
        startIcon={<FolderOpenIcon fontSize="small" />}
        className={classes.folderButton}
        onClick={() => void folder.pickFolder?.()}
      >
        <span className={classes.folderName}>{folder.name}</span>
      </Button>
    </Tooltip>
  );
  const quickFilters = onQueryChange && (section === "recordings" || section === "timeline") && (
    <QuickFilters recordings={recordings} query={query} onQueryChange={onQueryChange} />
  );
  const areaChip = area && section === "recordings" && (
    <Chip
      size="small"
      color="primary"
      label={t("inMapArea")}
      onDelete={() => {
        setArea(undefined);
      }}
    />
  );
  const groupChip = group != undefined && (
    <Chip
      size={narrowWindow ? "small" : undefined}
      label={group}
      onDelete={() => {
        setGroup(undefined);
        setSelectedId(undefined);
      }}
    />
  );
  const gpsSelect = view === "map" && gpsTopics.length > 1 && (
    <Select
      size="small"
      value={gpsTopic ?? ""}
      onChange={(event) => {
        setGpsTopic(event.target.value === "" ? undefined : event.target.value);
      }}
    >
      <MenuItem value="">{t("gpsTopicAuto")}</MenuItem>
      {gpsTopics.map((topic) => (
        <MenuItem key={topic} value={topic}>
          <TopicName name={topic} />
        </MenuItem>
      ))}
    </Select>
  );
  const viewSwitch = viewProp == undefined && section === "recordings" && (
    <ToggleButtonGroup
      size="small"
      value={view}
      onChange={(_event, value: "list" | "grid" | "map" | null) => {
        if (value) {
          setView(value);
          closeOptions();
        }
      }}
    >
      <ToggleButton value="list">{t("listView")}</ToggleButton>
      <ToggleButton value="grid">{t("gridView")}</ToggleButton>
      <ToggleButton value="map">{t("mapView")}</ToggleButton>
    </ToggleButtonGroup>
  );
  const sectionSwitch = sections && (
    <ToggleButtonGroup
      size="small"
      value={section}
      aria-label={t("catalogSections")}
      onChange={(_event, value: CatalogSection | null) => {
        if (value) {
          selectSection(value);
          closeOptions();
        }
      }}
    >
      <ToggleButton value="recordings">{t("recordings")}</ToggleButton>
      <ToggleButton value="timeline">{t("timeline")}</ToggleButton>
      <ToggleButton value="devices">{t("devices")}</ToggleButton>
      <ToggleButton value="events">{t("events")}</ToggleButton>
      <ToggleButton value="datasets">{t("datasets")}</ToggleButton>
      {recordings.some((r) => r.session) && (
        <ToggleButton value="sessions">{t("sessions")}</ToggleButton>
      )}
      {recordings.some((r) => r.episode) && (
        <ToggleButton value="episodes">{t("episodes")}</ToggleButton>
      )}
    </ToggleButtonGroup>
  );
  const clockSwitch = section === "timeline" && absoluteRange && relativeRange && (
    <ToggleButtonGroup
      size="small"
      value={clock}
      aria-label={t("timelineClock")}
      onChange={(_event, value: TimelineClock | null) => {
        if (value != undefined) {
          setClock(value);
        }
      }}
    >
      <ToggleButton value="wall">{t("wallClockTime")}</ToggleButton>
      <ToggleButton value="relative">{t("relativeTime")}</ToggleButton>
    </ToggleButtonGroup>
  );

  return (
    <Stack
      className={cx(classes.root, classes.dropZone, dragging && classes.dragging)}
      {...dropProps}
    >
      {narrowWindow ? (
        // Little room: one line and the filters, the rest behind a button. The details, a page of
        // their own there, need none of it.
        !detailsOnly && (
          <>
            <div className={classes.header}>
              {folderButton}
              <Typography variant="body2" noWrap color="textSecondary" className={classes.info}>
                {progress ? t("indexing", progress) : [countText, info].filter(Boolean).join(" · ")}
              </Typography>
              {gpsSelect}
              <Button
                size="small"
                color="inherit"
                aria-haspopup="dialog"
                aria-expanded={optionsAnchor != undefined}
                onClick={(event) => {
                  setOptionsAnchor(event.currentTarget);
                }}
              >
                {t("viewOptions")}
                <ExpandMoreIcon fontSize="small" />
              </Button>
            </div>
            <div className={classes.chips}>
              {section !== "recordings" && (
                <Chip
                  size="small"
                  color="primary"
                  label={t(section)}
                  onDelete={() => {
                    selectSection("recordings");
                  }}
                />
              )}
              {groupChip}
              {areaChip}
              {clockSwitch}
              {quickFilters}
            </div>
            <Popover
              open={optionsAnchor != undefined}
              anchorEl={optionsAnchor}
              onClose={closeOptions}
              anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
              transformOrigin={{ vertical: "top", horizontal: "right" }}
            >
              <div role="dialog" aria-label={t("viewOptions")} className={classes.options}>
                {viewSwitch}
                {sectionSwitch}
                <div className={classes.stackedSort} role="group" aria-label={t("sortBy")}>
                  {sortLabel("name", t("name"))}
                  {sortLabel("start", t("start"))}
                  {sortLabel("duration", t("duration"))}
                  {sortLabel("size", t("size"))}
                </div>
                <Stack direction="row" gap={1} flexWrap="wrap">
                  <Button
                    size="small"
                    startIcon={<SyncIcon fontSize="small" />}
                    disabled={!canRescan}
                    onClick={() => {
                      closeOptions();
                      void folder.rescan?.();
                    }}
                  >
                    {t("rescan")}
                  </Button>
                  {extraOptions}
                </Stack>
              </div>
            </Popover>
          </>
        )
      ) : (
        <>
          {/* One line: folder, count, filters, then the view's controls. */}
          <div className={classes.header}>
            {folderButton ?? (
              <Typography variant="subtitle2" noWrap className={classes.folderName}>
                {folder.name}
              </Typography>
            )}
            <Typography variant="body2" noWrap color="textSecondary">
              {countText}
            </Typography>
            {progress && (
              <>
                <Typography variant="body2" noWrap color="textSecondary">
                  {t("indexing", progress)}
                </Typography>
                <LinearProgress
                  className={classes.progress}
                  variant="determinate"
                  value={progress.total === 0 ? 100 : (progress.done / progress.total) * 100}
                />
              </>
            )}
            {quickFilters}
            {areaChip}
            <div className={classes.spacer} />
            {gpsSelect}
            {viewSwitch}
            <Tooltip title={t("rescanDescription")}>
              <span>
                <IconButton
                  size="small"
                  aria-label={t("rescan")}
                  disabled={!canRescan}
                  onClick={() => void folder.rescan?.()}
                >
                  <SyncIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          </div>
          {sections && (
            <div className={classes.header}>
              {sectionSwitch}
              {groupChip}
              {clockSwitch}
            </div>
          )}
        </>
      )}
      {errorAlert}
      {folder.searchMoments && section === "recordings" && !detailsOnly && (
        <CatalogMomentResults
          recordings={inArea}
          isLimited={area != undefined}
          query={query}
          searchMoments={folder.searchMoments}
          titleOf={titleOf}
          onOpen={(recording, time) => void open(recording, { time })}
        />
      )}
      <Stack direction="row" className={cx(classes.body, detailsOnly && classes.detailsOnly)}>
        {section === "events" ? (
          <CatalogEvents
            recordings={recordings}
            query={query}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
        ) : browsingGroups ? (
          <List dense disablePadding className={classes.scroller}>
            {groups.length === 0 && !progress && (
              <Typography color="textSecondary">{t("noGroups")}</Typography>
            )}
            {groups.map(([name, count]) => (
              <ListItemButton
                key={name}
                onClick={() => {
                  setGroup(name);
                  onQueryChange?.("");
                }}
              >
                <ListItemText primary={name} secondary={t("recordingCount", { count })} />
              </ListItemButton>
            ))}
          </List>
        ) : view === "map" ? (
          <Suspense fallback={<div className={classes.list} />}>
            <CatalogMap
              recordings={shown}
              gpsTopic={gpsTopic}
              selected={selected}
              onSelect={setSelectedId}
              onSearchArea={setArea}
            />
          </Suspense>
        ) : view === "grid" ? (
          <div ref={scrollRef} className={classes.grid}>
            {shown.length === 0 && progress == undefined && error == undefined && (
              <Typography className={classes.message} color="textSecondary">
                {recordings.length === 0 ? t("noRecordings") : noMatchesText}
              </Typography>
            )}
            <CardRows recordings={shown} selectedId={selectedId} gridRef={scrollRef}>
              {(r) => (
                <ButtonBase
                  key={r.id}
                  className={cx(classes.card, r.id === selectedId && classes.selectedCard)}
                  onClick={() => {
                    setSelectedId(r.id);
                  }}
                  onDoubleClick={() => void open(r)}
                >
                  <AnimatedThumbnail recording={r} className={classes.cardThumbnail} scrub />
                  <Stack direction="row" alignItems="center" gap={1} className={classes.cardTitle}>
                    <Typography variant="body2" noWrap title={r.name}>
                      {titleOf(r)}
                    </Typography>
                    {r.error != undefined && (
                      <Tooltip title={r.error}>
                        <Chip size="small" clickable={false} color="error" label={t("error")} />
                      </Tooltip>
                    )}
                    {r.noSummary === true && (
                      <Tooltip title={t("noSummaryDescription")}>
                        <Chip size="small" clickable={false} label={t("noSummary")} />
                      </Tooltip>
                    )}
                  </Stack>
                  <Typography variant="caption" noWrap color="textSecondary">
                    {recordingCaption(r, timeZone) || "\u00a0"}
                  </Typography>
                </ButtonBase>
              )}
            </CardRows>
          </div>
        ) : (
          <Stack className={classes.list}>
            {section === "timeline" ? (
              <div className={cx(classes.row, classes.headRow, classes.timelineRow)}>
                {sortLabel("start", t("start"))}
                {range && (
                  <Stack direction="row" justifyContent="space-between" gap={1}>
                    <Typography variant="caption">
                      {formatCatalogTime(range.start, timeZone)}
                    </Typography>
                    <Typography variant="caption">
                      {formatCatalogTime(range.end, timeZone)}
                    </Typography>
                  </Stack>
                )}
              </div>
            ) : phoneRows ? undefined : stacked ? (
              <div className={cx(classes.row, classes.headRow, classes.stackedRow)}>
                <span />
                <div className={classes.stackedSort}>
                  {sortLabel("name", t("name"))}
                  {sortLabel("start", t("start"))}
                  {sortLabel("duration", t("duration"))}
                  {sortLabel("size", t("size"))}
                </div>
              </div>
            ) : (
              <div className={cx(classes.row, classes.headRow, compact && classes.compactRow)}>
                <span />
                {sortLabel("name", t("name"))}
                {sortLabel("start", t("start"))}
                {sortLabel("duration", t("duration"))}
                {sortLabel("size", t("size"))}
                {!compact && sortLabel("messages", t("messages"))}
                {!compact && sortLabel("topics", t("topics"))}
              </div>
            )}
            <div ref={scrollRef} className={classes.scroller}>
              {timelineRows.length === 0 && progress == undefined && error == undefined && (
                <Typography className={classes.message} color="textSecondary">
                  {section === "timeline"
                    ? t("noRecordingTimes")
                    : recordings.length === 0
                      ? t("noRecordings")
                      : noMatchesText}
                </Typography>
              )}
              <div
                style={{
                  height: virtualizer.getTotalSize(),
                  position: "relative",
                }}
              >
                {virtualizer.getVirtualItems().map((item) => {
                  const r = timelineRows[item.index]!;
                  if (section === "timeline") {
                    return (
                      <ButtonBase
                        key={r.id}
                        className={cx(
                          classes.row,
                          classes.bodyRow,
                          classes.timelineRow,
                          r.id === selectedId && classes.selectedRow,
                        )}
                        style={{ transform: `translateY(${item.start}px)` }}
                        onClick={() => {
                          setSelectedId(r.id);
                        }}
                        onDoubleClick={() => void open(r)}
                      >
                        <Typography noWrap variant="body2" title={r.name}>
                          {titleOf(r)}
                        </Typography>
                        <Tooltip title={recordingCaption(r, timeZone)}>
                          <div className={classes.timelineTrack}>
                            <div className={classes.timelineBar} style={timelineBar(r, range)} />
                          </div>
                        </Tooltip>
                      </ButtonBase>
                    );
                  }
                  const path = r.source.type === "local-file" ? r.source.path : r.source.url;
                  // Recents know files by their file name; a live recording's title is its machine.
                  const lastOpened = lastOpenedByName.get(
                    r.source.type === "local-file"
                      ? (r.source.path.split("/").pop() ?? r.name)
                      : r.name,
                  );
                  const caption = [
                    lastOpened != undefined
                      ? t("openedAgo", {
                          ago: formatTimeAgo(lastOpened, Date.now(), i18n.language),
                        })
                      : undefined,
                    r.description ?? (path !== r.name ? path : undefined),
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  // Stacked, a machine's recordings are told apart by when they were made
                  const start = wallStart(r);
                  const [title, below] =
                    stacked && start
                      ? phoneRows && isLive(r)
                        ? [formatShort(start, timeZone), titleOf(r)]
                        : [titleOf(r), formatShort(start, timeZone)]
                      : [titleOf(r)];
                  const length = lengthCaption(r);
                  const duration =
                    r.start && r.end ? formatDurationCompact(subtract(r.end, r.start)) : "–";
                  const size = r.size != undefined ? formatByteSize(r.size) : "–";
                  return (
                    <ButtonBase
                      key={r.id}
                      className={cx(
                        classes.row,
                        classes.bodyRow,
                        compact && classes.compactRow,
                        stacked && classes.stackedRow,
                        phoneRows && classes.phoneRow,
                        r.id === selectedId && classes.selectedRow,
                      )}
                      style={{ transform: `translateY(${item.start}px)` }}
                      onClick={() => {
                        setSelectedId(r.id);
                      }}
                      onDoubleClick={() => void open(r)}
                    >
                      <RecordingThumbnail recording={r} />
                      <Stack style={{ minWidth: 0 }}>
                        <Stack direction="row" alignItems="center" gap={1} style={{ minWidth: 0 }}>
                          <Typography variant="body2" noWrap title={r.name}>
                            {title}
                          </Typography>
                          {r.error != undefined && (
                            <Tooltip title={r.error}>
                              <Chip
                                size="small"
                                clickable={false}
                                color="error"
                                label={t("error")}
                              />
                            </Tooltip>
                          )}
                          {r.noSummary === true && (
                            <Tooltip title={t("noSummaryDescription")}>
                              <Chip size="small" clickable={false} label={t("noSummary")} />
                            </Tooltip>
                          )}
                        </Stack>
                        {stacked ? (
                          // What is below gives way (ending in "…") before duration and size do.
                          <Typography
                            variant="caption"
                            color="textSecondary"
                            className={classes.stackedCaption}
                            title={formatStart(r, timeZone)}
                          >
                            <span>{below}</span>
                            <span>
                              {below != undefined && length !== "" && " · "}
                              {length}
                            </span>
                          </Typography>
                        ) : (
                          caption !== "" && (
                            <Typography variant="caption" noWrap color="textSecondary">
                              {caption}
                            </Typography>
                          )
                        )}
                      </Stack>
                      {!stacked && (
                        <>
                          <Typography variant="body2" noWrap>
                            {formatStart(r, timeZone)}
                          </Typography>
                          <Typography variant="body2" className={classes.numeric}>
                            {duration}
                          </Typography>
                          <Typography variant="body2" className={classes.numeric}>
                            {size}
                          </Typography>
                        </>
                      )}
                      {!compact && (
                        <>
                          <Typography variant="body2" className={classes.numeric}>
                            {r.messages?.toLocaleString() ?? "–"}
                          </Typography>
                          <Tooltip
                            title={r.topics
                              ?.slice(0, 30)
                              .map((topic) => topic.name)
                              .join("\n")}
                            classes={{ tooltip: classes.topicsTooltip }}
                          >
                            <Typography variant="body2" className={classes.numeric}>
                              {r.topics?.length ?? "–"}
                            </Typography>
                          </Tooltip>
                        </>
                      )}
                    </ButtonBase>
                  );
                })}
              </div>
            </div>
          </Stack>
        )}
        {selected && (
          <RecordingDetails
            key={`${selected.id}|${topicTerm ?? ""}`}
            recording={selected}
            initialFilter={topicTerm}
            loadPreview={loadSelectedPreview}
            onOpen={() => void open(selected)}
            actions={folder.recordingActions?.(selected)}
            onClose={() => {
              setSelectedId(undefined);
            }}
          />
        )}
      </Stack>
    </Stack>
  );
}
