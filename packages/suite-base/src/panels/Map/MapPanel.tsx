// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { toSec } from "@foxglove/rostime";
import { Button, Chip, alpha, chipClasses } from "@mui/material";
import type { FeatureCollection } from "geojson";
import * as _ from "lodash-es";
import {
  GeoJSONSource,
  LngLatBounds,
  MapGeoJSONFeature,
  Map as MapLibreMap,
  MapMouseEvent,
  Popup,
  ScaleControl,
  StyleSpecification,
} from "maplibre-gl";
import { closeSnackbar, enqueueSnackbar } from "notistack";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { makeStyles } from "tss-react/mui";
import { useDebounce } from "use-debounce";

import { filterMap, pushAll } from "@digitalis/den/collection";
import { useDeepMemo, useLatest } from "@digitalis/hooks";
import Logger from "@digitalis/log";
import { MessagePath, parseMessagePath } from "@digitalis/message-path";
import { MessageEvent, SettingsTreeAction, Topic } from "@digitalis/suite";
import { AppSetting } from "@digitalis/suite-base/AppSetting";
import { simpleGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/simpleGetMessagePathDataItems";
import { OVERLAY_TOOLBAR_BUTTON_SIZE } from "@digitalis/suite-base/components/OverlayToolbar";
import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import { BuiltinPanelExtensionContext } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { EarlierWindows } from "@digitalis/suite-base/components/PanelExtensionAdapter/EarlierWindows";
import {
  LiveHistoryRead,
  takeLive,
} from "@digitalis/suite-base/components/PanelExtensionAdapter/LiveHistoryRead";
import { PANEL_FLOATING_TOOLBAR_HEIGHT } from "@digitalis/suite-base/components/PanelToolbar/constants";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import { topicSegmentColor } from "@digitalis/suite-base/components/TopicName/topicSegmentColor";
import { addTopicsDrop } from "@digitalis/suite-base/panels/shared/pathDrop";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { turboColorString } from "@digitalis/suite-base/util/colorUtils";
import { formatTime } from "@digitalis/suite-base/util/formatTime";
import { darkColor, lineColors } from "@digitalis/suite-base/util/plotColors";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import showOpenFilePicker from "@digitalis/suite-base/util/showOpenFilePicker";
import { upperBound } from "@digitalis/suite-base/util/sortedSearch";
import { formatTimeRaw, isAbsoluteTime } from "@digitalis/suite-base/util/time";
import { toError } from "@digitalis/suite-base/util/toError";
import { fontWeight, overlay, radius } from "@digitalis/theme";

import { AutoHideAttributionControl } from "./AutoHideAttributionControl";
import { FollowCamera } from "./FollowCamera";
import { type MapExportSource, MapToolbar } from "./MapToolbar";
import { MAP_BUTTONS } from "./buttons";
import { sampleAt, speedUnitLabel, speedValues, valueRange } from "./colorBy";
import {
  applySettingsAction,
  buildSettingsTree,
  Config,
  DEFAULT_POINT_SIZE,
  isTopicShown,
  normalizeConfig,
  shouldSaveView,
  showTopics,
  unsupportedValuePath,
} from "./config";
import {
  type ExportTrack,
  geoJsonToExport,
  recordingToExport,
  trackToExport,
} from "./exportGeodata";
import {
  ARROW_IMAGE,
  ColorScale,
  createArrowImage,
  cutToTrail,
  currentFeatures,
  DataSource,
  DrawnTrack,
  emptyOverlayData,
  fixPasses,
  geoJsonFeatures,
  groupHitsByTopic,
  headingFromTrack,
  INTERACTIVE_LAYERS,
  lngLatOf,
  NavMessage,
  OVERLAY,
  OverlaySource,
  overlayStyle,
  resolveTrackFix,
  trackFixKey,
  trackFeatures,
  toCompassDegrees,
  trackFlushDelayMs,
} from "./features";
import { GEODATA_EXTENSIONS, type Geodata, loadGeodata, openGeodataFile } from "./geodataFile";
import { type GeoTiffTiles, loadGeoTiff } from "./geotiff";
import { placeFix } from "./gpsLink";
import {
  composeStyle,
  fetchVectorStyle,
  geodataLayerIds,
  LOCAL_FILE_SCHEME,
  resolveSource,
  SourceParams,
  validateSourceUrl,
} from "./layers";
import { clearMapCache, hasSavedMaps, subscribeSavedMaps } from "./mapCache";
import { mapToPng } from "./mapPicture";
import { followConnection, transformRequest } from "./maplibre";
import { type PlacedTrack, placeCurrent, placeTracks } from "./placeTopics";
import { forgetSavedSources, loadSavedSources, rememberSource } from "./savedSources";
import {
  GeoJsonMessage,
  isFramedSchema,
  isGeoJSONMessage,
  isPathSchema,
  isPositionSchema,
  isSupportedSchema,
  isValidMapMessage,
  positionLabel,
  readPositions,
} from "./support";
import {
  extendThinnedTrack,
  SampleStore,
  thinTrack,
  ThinnedTrack,
  thinViewCovers,
  thinViewFor,
  ThinView,
  TrackStore,
} from "./track";
import { useGpsLinker } from "./useGpsLinker";

const log = Logger.getLogger(__filename);

/** Track points drawn at once, over all topics; the track is thinned to fit. */
const TRACK_POINT_BUDGET = 50_000;

/** `id` tells hovered things apart: the same fix or feature keeps its popup. */
type NavHit = { kind: "nav"; id: unknown; message: NavMessage; value?: string };

type Hit = NavHit | { kind: "geojson"; id: unknown; message: GeoJsonMessage; name?: string };

type View = Pick<Config, "center" | "zoomLevel" | "bearing" | "pitch">;

function eventTimeSec(event: MessageEvent): number {
  return toSec(event.receiveTime);
}

function popupRoot(): HTMLElement {
  const root = document.createElement("div");
  root.style.font = "12px/1.4 system-ui, sans-serif";
  return root;
}

/**
 * `TopicName` for the popups, which MapLibre takes as DOM. Segments carry the color of both themes,
 * so an open popup follows a theme change.
 */
function topicNameElement(name: string): HTMLElement {
  const root = document.createElement("span");
  name.split("/").forEach((segment, index) => {
    if (index > 0) {
      const separator = document.createElement("span");
      separator.className = "topic-separator";
      separator.textContent = "/";
      root.appendChild(separator);
    }
    const el = document.createElement("span");
    el.className = "topic-segment";
    el.textContent = segment;
    el.style.setProperty("--topic-dark", topicSegmentColor(segment, "dark"));
    el.style.setProperty("--topic-light", topicSegmentColor(segment, "light"));
    root.appendChild(el);
  });
  return root;
}

function hitContent(hit: Hit, timezone: string | undefined): HTMLElement {
  const root = popupRoot();
  const line = (content: string | HTMLElement, style?: { bold: boolean }) => {
    const el = document.createElement("div");
    el.append(content);
    if (style?.bold === true) {
      el.style.fontWeight = "600";
    }
    root.appendChild(el);
  };
  if (hit.kind === "geojson" && hit.name) {
    line(hit.name, { bold: true });
  }
  line(topicNameElement(hit.message.topic), { bold: hit.kind === "nav" });
  line(stampText(hit.message, timezone));
  if (hit.kind === "nav") {
    const { latitude, longitude, altitude } = hit.message.message;
    line(`${latitude.toFixed(7)}, ${longitude.toFixed(7)}`);
    if (altitude != undefined && isFinite(altitude)) {
      line(`alt ${altitude.toFixed(2)} m`);
    }
    line(positionLabel(hit.message));
    if (hit.value != undefined) {
      line(hit.value, { bold: true });
    }
  }
  return root;
}

/** Going to coordinates zooms in at least this far, to see what is around them. */
const GO_TO_MIN_ZOOM = 16;

/** Rows listed per topic, and topics listed, when several features are under the cursor. */
const ROWS_PER_TOPIC = 3;
const TOPICS_LISTED = 6;

/** In the app's time zone setting, like the other panels; undefined is the system's */
function stampText(message: MessageEvent, timezone: string | undefined): string {
  const stamp = message.receiveTime;
  return isAbsoluteTime(stamp) ? formatTime(stamp, timezone) : `${formatTimeRaw(stamp)} s`;
}

/**
 * One popup for everything under the cursor: a topic heading per group, then a row per hit (time
 * and its key field). Rows are buttons that `onPick` the hit once the popup is pinned.
 */
function hitsContent(
  groups: readonly Hit[][],
  onPick: (message: MessageEvent) => void,
  timezone: string | undefined,
): HTMLElement {
  const root = popupRoot();
  const add = (className: string, ...content: (string | HTMLElement)[]) => {
    const el = document.createElement("div");
    el.append(...content);
    el.className = className;
    root.appendChild(el);
  };
  for (const group of groups.slice(0, TOPICS_LISTED)) {
    const { topic } = group[0]!.message;
    const count = group.length;
    add("hit-topic", topicNameElement(topic), count > 1 ? ` (${count})` : "");
    for (const hit of group.slice(0, ROWS_PER_TOPIC)) {
      const detail =
        hit.kind === "geojson"
          ? (hit.name ?? "feature")
          : (hit.value ?? positionLabel(hit.message));
      const row = document.createElement("button");
      row.type = "button";
      row.className = "hit-row";
      row.textContent = `${stampText(hit.message, timezone)} · ${detail}`;
      row.addEventListener("click", () => {
        onPick(hit.message);
      });
      root.appendChild(row);
    }
    if (count > ROWS_PER_TOPIC) {
      add(
        "hit-more",
        `+${count - ROWS_PER_TOPIC} more, last ${stampText(group[group.length - 1]!.message, timezone)}`,
      );
    }
  }
  if (groups.length > TOPICS_LISTED) {
    add("hit-more", `+${groups.length - TOPICS_LISTED} more topics`);
  }
  return root;
}

function extendWithCoordinates(bounds: LngLatBounds, coords: unknown): void {
  if (Array.isArray(coords) && typeof coords[0] === "number" && typeof coords[1] === "number") {
    // MapLibre throws on others, and one bad position must not keep the rest out of view
    if (isFinite(coords[0]) && Math.abs(coords[1]) <= 90) {
      bounds.extend([coords[0], coords[1]]);
    }
  } else if (Array.isArray(coords)) {
    for (const c of coords) {
      extendWithCoordinates(bounds, c);
    }
  }
}

/** Keeps fitted data clear of the buttons over the map. */
const FIT_PADDING_PX = 48;

const useStyles = makeStyles()((theme) => ({
  root: {
    position: "relative",
    width: "100%",
    height: "100%",
    overflow: "hidden",
    ".maplibregl-ctrl-top-right": { top: PANEL_FLOATING_TOOLBAR_HEIGHT },
    backgroundColor: theme.palette.background.default,
    "& .maplibregl-popup-content": {
      backgroundColor: theme.palette.background.paper,
      color: theme.palette.text.primary,
      boxShadow: theme.shadows[4],
      padding: theme.spacing(0.75, 1),
    },
    "& .maplibregl-popup-tip": { display: "none" },
    // The list of a stack under the cursor: rows become clickable once a click pins it.
    "& .maplibregl-popup .hit-topic": {
      fontWeight: fontWeight.strong,
      marginTop: theme.spacing(0.25),
    },
    "& .maplibregl-popup .topic-segment": { color: `var(--topic-${theme.palette.mode})` },
    "& .maplibregl-popup .topic-separator": { color: theme.palette.text.secondary },
    "& .maplibregl-popup .hit-more": { color: theme.palette.text.secondary },
    "& .maplibregl-popup .hit-row": {
      display: "block",
      width: "100%",
      padding: theme.spacing(0, 0.5),
      border: 0,
      borderRadius: theme.shape.borderRadius,
      background: "none",
      color: "inherit",
      font: "inherit",
      textAlign: "left",
    },
    "& .maplibregl-popup.pinned .hit-row": { cursor: "pointer" },
    "& .maplibregl-popup.pinned .hit-row:hover": {
      backgroundColor: theme.palette.action.hover,
    },
    // Above the panel's own overlays (legends, toolbar).
    "& .maplibregl-popup": { zIndex: 3 },
    // Theme MapLibre's built-in controls.
    "& .maplibregl-ctrl-icon, & .maplibregl-ctrl-attrib-button": {
      filter: theme.palette.mode === "dark" ? "invert(1)" : undefined,
    },
    "& .maplibregl-ctrl-attrib, & .maplibregl-ctrl-attrib.maplibregl-compact": {
      backgroundColor: alpha(theme.palette.background.paper, 0.85),
      color: theme.palette.text.secondary,
      "& a": { color: theme.palette.text.secondary },
    },
    "& .maplibregl-ctrl-scale": {
      backgroundColor: alpha(theme.palette.background.paper, 0.85),
      color: theme.palette.text.primary,
      borderColor: theme.palette.text.primary,
    },
  },
  // MapLibre adds `.maplibregl-map { position: relative }`, so size explicitly.
  map: { width: "100%", height: "100%" },
  recenter: {
    flexShrink: 0,
    pointerEvents: "auto",
    "@media (pointer: coarse)": { minHeight: 40 },
  },
  legends: {
    minHeight: 0,
    overflowY: "auto",
    pointerEvents: "auto",
    display: "flex",
    flexDirection: "column",
    gap: theme.spacing(0.5),
  },
  legend: {
    width: 180,
    padding: theme.spacing(0.5, 1),
    borderRadius: theme.shape.borderRadius,
    backgroundColor: alpha(theme.palette.background.paper, 0.9),
    boxShadow: theme.shadows[2],
    fontSize: theme.typography.caption.fontSize,
    color: theme.palette.text.primary,
  },
  legendTitle: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  legendBar: { height: 8, borderRadius: 2, margin: theme.spacing(0.25, 0) },
  legendScale: {
    display: "flex",
    justifyContent: "space-between",
    color: theme.palette.text.secondary,
    fontVariantNumeric: "tabular-nums",
  },
  notice: {
    position: "absolute",
    top: `calc(10px + ${PANEL_FLOATING_TOOLBAR_HEIGHT})`,
    left: "50%",
    transform: "translateX(-50%)",
    // Stay between the tool bar on the left and the zoom controls on the right (10px insets).
    maxWidth: `calc(100% - ${2 * (10 + OVERLAY_TOOLBAR_BUTTON_SIZE + 10)}px)`,
    // Wrap instead of truncating, so the whole notice stays readable in a narrow panel.
    height: "auto",
    borderRadius: radius.control,
    backgroundColor: overlay.background,
    color: overlay.text,
    [`& .${chipClasses.label}`]: {
      whiteSpace: "normal",
      textAlign: "center",
      paddingBlock: theme.spacing(0.25),
    },
  },
}));

/** Themed container; rendered inside ThemeProvider so it follows the panel's color scheme. */
function MapFrame(
  props: React.PropsWithChildren<{
    containerRef: React.RefObject<HTMLDivElement | null>;
  }>,
): React.JSX.Element {
  const { classes } = useStyles();
  return (
    <div className={classes.root}>
      <div ref={props.containerRef} className={classes.map} />
      {props.children}
    </div>
  );
}

/** CSS gradient of the color scale; reversed scales map high values to the low end. */
const LEGEND_GRADIENT = Array.from({ length: 11 }, (_unused, i) => turboColorString(i / 10));

function ColorLegends(props: {
  legends: { topic: string; title: string; range: [number, number]; reverse: boolean }[];
}): React.JSX.Element {
  const { classes } = useStyles();
  return (
    <div className={classes.legends}>
      {props.legends.map(({ topic, title, range, reverse }) => (
        <div key={topic} className={classes.legend}>
          <div className={classes.legendTitle} title={`${topic}: ${title}`}>
            <TopicName name={topic} /> · {title}
          </div>
          <div
            className={classes.legendBar}
            style={{
              background: `linear-gradient(to ${reverse ? "left" : "right"}, ${LEGEND_GRADIENT.join(", ")})`,
            }}
          />
          <div className={classes.legendScale}>
            <span>{Number(range[0].toPrecision(4))}</span>
            <span>{Number(range[1].toPrecision(4))}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Shown while following is paused; labeled, so that it explains why the map stopped moving. */
function RecenterButton({ onClick }: { onClick: () => void }): React.JSX.Element {
  const { classes } = useStyles();
  const title = usePanelButtonTitle(MAP_BUTTONS.recenter);
  const Icon = MAP_BUTTONS.recenter.icon;
  return (
    <Button
      variant="contained"
      size="small"
      startIcon={<Icon />}
      className={classes.recenter}
      onClick={onClick}
    >
      {title}
    </Button>
  );
}

function MapNotice(props: { children: string; onClose?: () => void }): React.JSX.Element {
  const { classes } = useStyles();
  return (
    <Chip size="small" label={props.children} onDelete={props.onClose} className={classes.notice} />
  );
}

/**
 * Tracks of the overlays sent to the map, by generation. Features the map still shows may be from
 * an overlay's previous one, so hovers resolve against the tracks their features were built from.
 */
type TrackGenerations = { next: number; tracks: Map<number, readonly DrawnTrack[]> };

/** Sends `tracks` to the map and keeps this overlay's last two generations of them. */
function useTrackOverlay(
  tracks: readonly DrawnTrack[],
  pointSource: OverlaySource,
  lineSource: OverlaySource,
  generations: React.RefObject<TrackGenerations>,
  setOverlay: (id: OverlaySource, data: FeatureCollection) => void,
): void {
  const ownRef = useRef<number[]>([]);
  useEffect(() => {
    const all = generations.current;
    const generation = all.next++;
    all.tracks.set(generation, tracks);
    ownRef.current.push(generation);
    if (ownRef.current.length > 2) {
      all.tracks.delete(ownRef.current.shift()!);
    }
    const { points, lines } = trackFeatures(tracks, generation);
    setOverlay(pointSource, points);
    setOverlay(lineSource, lines);
  }, [generations, lineSource, pointSource, setOverlay, tracks]);
}

type MapPanelProps = {
  context: BuiltinPanelExtensionContext;
};

function MapPanel({ context }: MapPanelProps): React.JSX.Element {
  const [config, setConfig] = useState<Config>(() => normalizeConfig(context.initialState));
  const configRef = useLatest(config);
  const [colorScheme, setColorScheme] = useState<"dark" | "light">("light");
  const [topics, setTopics] = useState<readonly Topic[]>([]);
  // Fixes per topic, in mutable stores; the state object is replaced when they change.
  const tracksRef = useRef(new Map<string, TrackStore>());
  const [tracks, setTracks] = useState({ stores: tracksRef.current });
  const [currentNav, setCurrentNav] = useState<ReadonlyMap<string, NavMessage[]>>(new Map());
  const [currentGeo, setCurrentGeo] = useState<ReadonlyMap<string, GeoJsonMessage>>(new Map());
  const [currentPaths, setCurrentPaths] = useState<ReadonlyMap<string, MessageEvent>>(new Map());
  // Only followed while a trail needs it, as it changes on every playback tick
  const [trailTime, setTrailTime] = useState<number | undefined>();
  const [previewTime, setPreviewTime] = useState<number | undefined>();
  const [renderDone, setRenderDone] = useState<() => void>(() => () => {});
  const [savedSources, setSavedSources] = useState(loadSavedSources);
  const savedSourcesRef = useLatest(savedSources);
  const [geodata, setGeodata] = useState<ReadonlyMap<string, Geodata>>(new Map());
  const [openFileError, setOpenFileError] = useState<string>();
  const canClearMaps = useSyncExternalStore(subscribeSavedMaps, hasSavedMaps);
  const [vectorStyles, setVectorStyles] = useState<ReadonlyMap<string, StyleSpecification>>(
    new Map(),
  );
  const [geoTiffs, setGeoTiffs] = useState<ReadonlyMap<string, GeoTiffTiles>>(new Map());
  const [sourceErrors, setSourceErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const [map, setMap] = useState<MapLibreMap | undefined>();
  /** Offline, and something the map needs isn't saved */
  const [isIncomplete, setIsIncomplete] = useState(false);
  /** Counts up when failed sources should load again */
  const [retries, setRetries] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const overlayData = useRef(emptyOverlayData());
  const measuringRef = useRef(false);
  const rangeTopicsRef = useRef(new Set<string>());
  // Recorded reads still running, by topic: a download waits for the whole track
  const trackReadsRef = useRef(new Map<string, AsyncIterable<unknown>>());
  // Live topics whose session history is being read: their live frames wait for it
  const liveTrackReadsRef = useRef(new Map<string, LiveHistoryRead>());
  const liveSampleReadsRef = useRef(new Map<string, LiveHistoryRead>());
  // Values of "color by message path" expressions over time, by path string.
  const samplesRef = useRef(new Map<string, SampleStore>());
  const [pathSamples, setPathSamples] = useState({ stores: samplesRef.current });
  const pathRangeTopicsRef = useRef(new Set<string>());
  const rememberedRef = useRef(new Set<string>());
  const viewRef = useRef<View>({
    center: config.center,
    zoomLevel: config.zoomLevel,
    bearing: config.bearing,
    pitch: config.pitch,
  });
  const didInitialFitRef = useRef(config.center != undefined);
  const [followCamera, setFollowCamera] = useState<FollowCamera | undefined>();
  const [isFollowPaused, setIsFollowPaused] = useState(false);

  // --- Topics -----------------------------------------------------------------------------

  const eligibleTopics = useMemo(
    () =>
      // Topics in the robot's own frames last, so they don't change the others' automatic colors
      _.sortBy(
        filterMap(topics, (topic) => {
          if (isSupportedSchema(topic.schemaName)) {
            return { name: topic.name, schemaName: topic.schemaName };
          }
          const schemaName = topic.convertibleTo?.find(isSupportedSchema);
          return schemaName ? { name: topic.name, schemaName } : undefined;
        }),
        ({ schemaName }) => isFramedSchema(schemaName),
      ),
    [topics],
  );
  const eligibleTopicsRef = useLatest(eligibleTopics);

  const { disabledTopics, shownFramedTopics } = config;
  const enabledTopics = useMemo(
    () =>
      eligibleTopics.filter((topic) => isTopicShown({ disabledTopics, shownFramedTopics }, topic)),
    [disabledTopics, eligibleTopics, shownFramedTopics],
  );
  const hiddenTopics = useDeepMemo(
    _.difference(
      eligibleTopics.map((t) => t.name),
      enabledTopics.map((t) => t.name),
    ),
  );
  const hasTrail = enabledTopics.some(
    ({ name }) => config.topicStyles[name]?.trailSeconds != undefined,
  );
  const hasTrailRef = useLatest(hasTrail);
  const currentTimeRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (hasTrail) {
      // Delivers the current time at once, or the ref already has it from an earlier watch
      context.watch("currentTime");
      setTrailTime(currentTimeRef.current);
    }
  }, [context, hasTrail]);
  const enabledNames = useMemo(() => new Set(enabledTopics.map((t) => t.name)), [enabledTopics]);
  const enabledNamesRef = useLatest(enabledNames);

  // Stable identity unless the set of enabled position topics changes, so unrelated settings
  // (layer opacity, colors, ...) don't re-read the whole recording.
  const navTopics = useDeepMemo(
    enabledTopics
      .filter((t) => isPositionSchema(t.schemaName))
      .map(({ name, schemaName }) => ({ name, schemaName })),
  );

  const navTopicsRef = useLatest(navTopics);

  const hasFramedTopic = enabledTopics.some((topic) => isFramedSchema(topic.schemaName));
  const {
    current: gpsLinks,
    liveTopics: linkTopics,
    addLive: addLiveLink,
  } = useGpsLinker(context, topics, {
    isEnabled: hasFramedTopic,
  });
  // Downloads wait for the placement, or they would lack these tracks
  const isPlacingRef = useLatest(gpsLinks == undefined && hasFramedTopic);
  // Positions in the robot's own frames on the Earth; topics that can't be placed are left out.
  // Tracks are apart from what is current, as redoing them on every playback tick would be slow.
  const placedRef = useRef(new Map<string, PlacedTrack>());
  const placedTracks = useMemo(
    () =>
      placeTracks({
        enabledTopics,
        stores: tracks.stores,
        linker: gpsLinks?.linker,
        cache: placedRef.current,
      }),
    [enabledTopics, gpsLinks, tracks],
  );
  const placed = useMemo(
    () =>
      placeCurrent({
        enabledTopics,
        stores: tracks.stores,
        currentNav,
        currentPaths,
        linker: gpsLinks?.linker,
      }),
    [currentNav, currentPaths, enabledTopics, gpsLinks, tracks],
  );
  // Stable while only positions change, so the settings aren't rebuilt on every message
  const placements = useDeepMemo(placed.placements);

  const colors = useMemo(() => {
    const result = new Map<string, string>();
    eligibleTopics.forEach((topic, i) => {
      result.set(topic.name, config.topicColors[topic.name] ?? lineColors[i % lineColors.length]!);
    });
    return result;
  }, [config.topicColors, eligibleTopics]);

  // --- Settings ---------------------------------------------------------------------------

  const settingsActionHandler = useCallback(
    (action: SettingsTreeAction) => {
      if (action.action === "perform-node-action" && action.payload.id === "forget-saved") {
        forgetSavedSources();
        rememberedRef.current.clear();
        setSavedSources([]);
        return;
      }
      if (action.action === "perform-node-action" && action.payload.id === "clear-offline-maps") {
        clearMapCache().catch((error: unknown) => {
          log.warn("Could not clear the offline maps", error);
          enqueueSnackbar("Could not clear the offline maps. Try again.", { variant: "error" });
        });
        return;
      }
      setConfig((prev) =>
        applySettingsAction(prev, action, savedSourcesRef.current, eligibleTopicsRef.current),
      );
    },
    [eligibleTopicsRef, savedSourcesRef],
  );

  const layerErrors = useMemo(() => {
    const errors = new Map<string, string>();
    for (const layer of config.layers) {
      const params = resolveSource(layer);
      const error = params ? sourceErrors.get(params.url) : undefined;
      if (error) {
        errors.set(layer.id, error);
      }
    }
    return errors;
  }, [config.layers, sourceErrors]);

  useEffect(() => {
    context.updatePanelSettingsEditor({
      actionHandler: settingsActionHandler,
      nodes: buildSettingsTree(config, eligibleTopics, savedSources, layerErrors, {
        placements,
        hasSavedMaps: canClearMaps,
      }),
    });
  }, [
    canClearMaps,
    config,
    context,
    eligibleTopics,
    layerErrors,
    placements,
    savedSources,
    settingsActionHandler,
  ]);

  useEffect(() => {
    // Drop the Leaflet-era fields once the config has been migrated.
    context.saveState({
      ...config,
      ...viewRef.current,
      layer: undefined,
      customTileUrl: undefined,
      maxNativeZoom: undefined,
    });
  }, [context, config]);

  // Drop a topic that is turned off from the topic list to show it again
  useEffect(() => {
    context.unstable_setMessagePathDropConfig(
      addTopicsDrop(
        (item) => hiddenTopics.includes(item.topicName),
        (dropped) => {
          setConfig((prev) =>
            showTopics(
              prev,
              eligibleTopicsRef.current.filter((topic) => dropped.includes(topic.name)),
            ),
          );
        },
      ),
    );
  }, [context, eligibleTopicsRef, hiddenTopics]);

  /** Remember custom sources that actually worked, for reuse in other panels and layouts. */
  const rememberWorkingSource = useCallback(
    (match: (layerId: string, params: SourceParams) => boolean) => {
      for (const layer of configRef.current.layers) {
        const custom = layer.custom;
        if (
          layer.source !== "custom" ||
          !custom?.url ||
          custom.url.startsWith(LOCAL_FILE_SCHEME) ||
          validateSourceUrl(custom)
        ) {
          continue;
        }
        const key = `${custom.kind}|${custom.url}`;
        if (match(layer.id, custom) && !rememberedRef.current.has(key)) {
          rememberedRef.current.add(key);
          setSavedSources(rememberSource(custom));
        }
      }
    },
    [configRef],
  );

  // --- Subscriptions ----------------------------------------------------------------------

  // Message paths that color a track or turn its arrow, parsed. Stable unless the set of paths changes.
  const valuePathNames = useDeepMemo(
    [
      ...new Set(
        enabledTopics.flatMap((topic) => {
          const style = config.topicStyles[topic.name];
          return [
            ...(style?.colorBy === "path" && style.colorPath ? [style.colorPath] : []),
            ...(style?.headingPath ? [style.headingPath] : []),
          ];
        }),
      ),
    ].sort(),
  );
  const valuePaths = useMemo(
    () =>
      filterMap(valuePathNames, (path) => {
        const parsed = parseMessagePath(path);
        return parsed && !unsupportedValuePath(parsed) ? { path, parsed } : undefined;
      }),
    [valuePathNames],
  );
  const valuePathsRef = useLatest(valuePaths);
  // The app time zone setting, read when a popup is built
  const timezoneRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const shown = _.uniqBy([...enabledTopics, ...linkTopics], (topic) => topic.name);
    const subscribed = new Set(shown.map((topic) => topic.name));
    context.subscribe([
      ...shown.map((topic) => ({
        topic: topic.name,
        convertTo: topic.schemaName,
        preload: false,
      })),
      // Topics read by "color by message path" (unless already subscribed above).
      ...[...new Set(valuePaths.map(({ parsed }) => parsed.topicName))]
        .filter((topic) => !subscribed.has(topic))
        .map((topic) => ({ topic, preload: false })),
    ]);
  }, [valuePaths, context, enabledTopics, linkTopics]);

  useEffect(
    () => () => {
      context.unsubscribeAll();
    },
    [context],
  );

  // Fixes go straight into the stores; re-renders are batched so long recordings don't redraw
  // once per range batch.
  const flushTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const trackLength = () => _.sumBy([...tracksRef.current.values()], (store) => store.length);
  const scheduleTrackFlush = useCallback((source: DataSource) => {
    flushTimer.current ??= setTimeout(
      () => {
        flushTimer.current = undefined;
        setTracks({ stores: tracksRef.current });
      },
      trackFlushDelayMs(trackLength(), source),
    );
  }, []);
  const appendTrack = useCallback(
    (
      messages: readonly MessageEvent[],
      source: DataSource,
      stores: Map<string, TrackStore> = tracksRef.current,
    ) => {
      for (const message of messages) {
        let store = stores.get(message.topic);
        if (!store) {
          store = new TrackStore(message.topic);
          stores.set(message.topic, store);
        }
        if (isValidMapMessage(message) && !isGeoJSONMessage(message)) {
          store.push(message);
        } else {
          store.addGap(message);
        }
      }
      scheduleTrackFlush(source);
    },
    [scheduleTrackFlush],
  );

  // The full track comes from the recorded range. GeoJSON is deliberately not ranged: each
  // message is a complete scene that replaces the previous one.
  // Reads are kept per topic: showing or hiding one topic must not drop the others' trails, which
  // on a live source (no range to read again) are gone for good.
  const navReadsRef = useRef({ context, reads: new Map<string, () => void>() });
  useLayoutEffect(() => {
    if (navReadsRef.current.context !== context) {
      for (const unsubscribe of navReadsRef.current.reads.values()) {
        unsubscribe();
      }
      navReadsRef.current = { context, reads: new Map() };
    }
    const { reads } = navReadsRef.current;
    const wanted = new Map(navTopics.map((topic) => [`${topic.name}\n${topic.schemaName}`, topic]));
    let removed = false;
    for (const [key, unsubscribe] of reads) {
      if (!wanted.has(key)) {
        unsubscribe();
        reads.delete(key);
        const name = key.slice(0, key.indexOf("\n"));
        tracksRef.current.delete(name);
        rangeTopicsRef.current.delete(name);
        liveTrackReadsRef.current.delete(name);
        trackReadsRef.current.delete(name);
        removed = true;
      }
    }
    if (removed) {
      setTracks({ stores: tracksRef.current });
    }
    for (const [key, topic] of wanted) {
      if (reads.has(key)) {
        continue;
      }
      let cancelled = false;
      const unsubscribe = context.unstable_subscribeMessageRange({
        topic: topic.name,
        convertTo: topic.schemaName,
        // Around the playhead first, so the track where the user looks shows at once
        playheadFirst: true,
        // A live source's trail starts with what the session kept, not when the panel opened
        liveHistory: true,
        onNewRangeIterator: async (iterator, info) => {
          // A new iterator replaces the topic's data (e.g. an edited user script); drop the old.
          tracksRef.current.get(topic.name)?.clear();
          scheduleTrackFlush("recorded");
          const live = info?.liveHistory === true ? new LiveHistoryRead() : undefined;
          if (live) {
            liveTrackReadsRef.current.set(topic.name, live);
          } else {
            rangeTopicsRef.current.add(topic.name);
            trackReadsRef.current.set(topic.name, iterator);
          }
          const earlier = new EarlierWindows<Map<string, TrackStore>>(
            () => new Map(),
            (stores) => {
              for (const [name, before] of stores) {
                let store = tracksRef.current.get(name);
                if (!store) {
                  store = new TrackStore(name);
                  tracksRef.current.set(name, store);
                }
                store.prepend(before);
                store.schemaName ||= before.schemaName;
              }
              scheduleTrackFlush("recorded");
            },
          );
          const done = await earlier
            .read(
              iterator,
              () => cancelled,
              (batch, into) => {
                live?.read(batch);
                const positions = readPositions(batch);
                if (positions.length > 0) {
                  appendTrack(positions, "recorded", into);
                }
              },
            )
            .finally(() => {
              if (trackReadsRef.current.get(topic.name) === iterator) {
                trackReadsRef.current.delete(topic.name);
              }
            });
          if (done && live && liveTrackReadsRef.current.get(topic.name) === live) {
            liveTrackReadsRef.current.delete(topic.name);
            const after = live.end();
            if (after.length > 0) {
              appendTrack(after, "live");
            }
          }
        },
      });
      reads.set(key, () => {
        cancelled = true;
        unsubscribe();
      });
    }
  }, [appendTrack, context, navTopics, scheduleTrackFlush]);
  useLayoutEffect(
    () => () => {
      clearTimeout(flushTimer.current);
      flushTimer.current = undefined;
      for (const unsubscribe of navReadsRef.current.reads.values()) {
        unsubscribe();
      }
      navReadsRef.current.reads.clear();
    },
    [],
  );

  // Batched like the track: each flush recolors the whole track.
  const sampleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const appendPathSamples = useCallback(
    (
      messages: readonly MessageEvent[],
      paths: readonly { path: string; parsed: MessagePath }[],
      source: DataSource,
      stores: Map<string, SampleStore> = samplesRef.current,
    ) => {
      let added = false;
      for (const { path, parsed } of paths) {
        for (const message of messages) {
          const value = simpleGetMessagePathDataItems(message, parsed).find(
            (item): item is number | bigint => typeof item === "number" || typeof item === "bigint",
          );
          if (value != undefined) {
            let store = stores.get(path);
            if (!store) {
              store = new SampleStore();
              stores.set(path, store);
            }
            store.push(eventTimeSec(message), Number(value));
            added = true;
          }
        }
      }
      if (!added) {
        return;
      }
      sampleTimer.current ??= setTimeout(
        () => {
          sampleTimer.current = undefined;
          setPathSamples({ stores: samplesRef.current });
        },
        // Each flush recolors the whole track, so it is paced by the track's length.
        trackFlushDelayMs(trackLength(), source),
      );
    },
    [],
  );

  // Recorded values for "color by message path", read per topic: changing one path re-reads only
  // its topic, and the other paths keep their (on live sources irrecoverable) samples.
  const pathReadsRef = useRef({ context, reads: new Map<string, () => void>() });
  useLayoutEffect(() => {
    if (pathReadsRef.current.context !== context) {
      for (const unsubscribe of pathReadsRef.current.reads.values()) {
        unsubscribe();
      }
      pathReadsRef.current = { context, reads: new Map() };
    }
    const { reads } = pathReadsRef.current;
    const byTopic = Map.groupBy(valuePaths, ({ parsed }) => parsed.topicName);
    // A topic's key is its paths: a changed path list reads the topic again
    const keyOf = (topic: string, paths: readonly { path: string }[]) =>
      [topic, ...paths.map(({ path }) => path).sort()].join("\n");
    const wanted = new Map(
      [...byTopic].map(([topic, paths]) => [keyOf(topic, paths), { topic, paths }]),
    );
    const wantedPaths = new Set(valuePaths.map(({ path }) => path));
    let removed = false;
    for (const [key, unsubscribe] of reads) {
      if (!wanted.has(key)) {
        unsubscribe();
        reads.delete(key);
        pathRangeTopicsRef.current.delete(key.slice(0, key.indexOf("\n")));
        liveSampleReadsRef.current.delete(key.slice(0, key.indexOf("\n")));
      }
    }
    for (const path of samplesRef.current.keys()) {
      if (!wantedPaths.has(path)) {
        samplesRef.current.delete(path);
        removed = true;
      }
    }
    if (removed) {
      setPathSamples({ stores: samplesRef.current });
    }
    for (const [key, { topic, paths }] of wanted) {
      if (reads.has(key)) {
        continue;
      }
      let cancelled = false;
      const unsubscribe = context.unstable_subscribeMessageRange({
        topic,
        playheadFirst: true,
        liveHistory: true,
        onNewRangeIterator: async (iterator, info) => {
          for (const { path } of paths) {
            samplesRef.current.get(path)?.clear();
          }
          setPathSamples({ stores: samplesRef.current });
          const live = info?.liveHistory === true ? new LiveHistoryRead() : undefined;
          if (live) {
            liveSampleReadsRef.current.set(topic, live);
          } else {
            pathRangeTopicsRef.current.add(topic);
          }
          const earlier = new EarlierWindows<Map<string, SampleStore>>(
            () => new Map(),
            (stores) => {
              for (const [path, before] of stores) {
                let store = samplesRef.current.get(path);
                if (!store) {
                  store = new SampleStore();
                  samplesRef.current.set(path, store);
                }
                store.prepend(before);
              }
              setPathSamples({ stores: samplesRef.current });
            },
          );
          const done = await earlier.read(
            iterator,
            () => cancelled,
            (batch, into) => {
              live?.read(batch);
              appendPathSamples(batch, paths, "recorded", into);
            },
          );
          if (done && live && liveSampleReadsRef.current.get(topic) === live) {
            liveSampleReadsRef.current.delete(topic);
            appendPathSamples(live.end(), paths, "live");
          }
        },
      });
      reads.set(key, () => {
        cancelled = true;
        unsubscribe();
      });
    }
  }, [appendPathSamples, valuePaths, context]);
  useLayoutEffect(
    () => () => {
      clearTimeout(sampleTimer.current);
      sampleTimer.current = undefined;
      for (const unsubscribe of pathReadsRef.current.reads.values()) {
        unsubscribe();
      }
      pathReadsRef.current.reads.clear();
    },
    [],
  );

  useLayoutEffect(() => {
    context.watch("topics");
    context.watch("currentFrame");
    context.watch("previewTime");
    context.watch("colorScheme");
    context.watch("didSeek");
    context.subscribeAppSettings([AppSetting.TIMEZONE]);

    context.onRender = (renderState, done) => {
      setRenderDone(() => done);
      if (renderState.appSettings) {
        const timezone = renderState.appSettings.get(AppSetting.TIMEZONE);
        timezoneRef.current = typeof timezone === "string" ? timezone : undefined;
      }
      setPreviewTime(renderState.previewTime);
      if (renderState.currentTime) {
        currentTimeRef.current = toSec(renderState.currentTime);
        if (hasTrailRef.current) {
          setTrailTime(currentTimeRef.current);
        }
      }

      if (renderState.topics) {
        setTopics((old) => (_.isEqual(old, renderState.topics) ? old : (renderState.topics ?? [])));
      }
      if (renderState.colorScheme) {
        setColorScheme(renderState.colorScheme);
      }

      // Live sources have no recorded range: collect "color by" values as they arrive.
      const livePathMessages =
        renderState.currentFrame &&
        takeLive(
          renderState.currentFrame.filter((m) => !pathRangeTopicsRef.current.has(m.topic)),
          liveSampleReadsRef.current,
        );
      if (livePathMessages && livePathMessages.length > 0 && valuePathsRef.current.length > 0) {
        appendPathSamples(livePathMessages, valuePathsRef.current, "live");
      }

      // After a seek the frame is a backfill: drop positions of topics it doesn't contain.
      if (renderState.didSeek === true) {
        setCurrentNav(new Map());
        setCurrentGeo(new Map());
        setCurrentPaths(new Map());
      }

      if (renderState.currentFrame) {
        addLiveLink(renderState.currentFrame);
      }
      const [paths, others] = _.partition(renderState.currentFrame, (m) =>
        isPathSchema(m.schemaName),
      );
      if (paths.length > 0) {
        setCurrentPaths((prev) => new Map([...prev, ...paths.map((m) => [m.topic, m] as const)]));
      }
      const enabled = readPositions(others).filter((m) => enabledNamesRef.current.has(m.topic));
      // Live sources have no recorded range: build the track from what arrives, outages included.
      const live = takeLive(
        enabled.filter((m) => !isGeoJSONMessage(m) && !rangeTopicsRef.current.has(m.topic)),
        liveTrackReadsRef.current,
      );
      if (live.length > 0) {
        appendTrack(live, "live");
      }
      const frame = enabled.filter(isValidMapMessage);
      if (frame.length === 0) {
        return;
      }
      const [geo, nav] = _.partition(frame, isGeoJSONMessage);
      if (nav.length > 0) {
        // Only replace topics present in this frame; other topics keep their last position.
        setCurrentNav((prev) => new Map([...prev, ...Map.groupBy(nav, (m) => m.topic)]));
      }
      if (geo.length > 0) {
        setCurrentGeo((prev) => {
          const next = new Map(prev);
          for (const message of geo) {
            next.set(message.topic, message);
          }
          return next;
        });
      }
    };

    return () => {
      context.onRender = undefined;
    };
  }, [
    addLiveLink,
    appendPathSamples,
    appendTrack,
    context,
    enabledNamesRef,
    hasTrailRef,
    valuePathsRef,
  ]);

  useEffect(() => {
    renderDone();
  }, [renderDone]);

  // --- Derived data -----------------------------------------------------------------------

  const visibleTracks = useMemo(
    () => [...placedTracks.values()].filter((t) => t.length > 0 && enabledNames.has(t.topic)),
    [enabledNames, placedTracks],
  );

  // "Color by": per-fix values from speed or a message path, with a range per topic.
  const { colorValues, legends } = useMemo(() => {
    const values = new Map<string, ColorScale>();
    const legendList: {
      topic: string;
      title: string;
      range: [number, number];
      reverse: boolean;
    }[] = [];
    for (const store of visibleTracks) {
      const { topic } = store;
      const style = config.topicStyles[topic];
      const colorBy = style?.colorBy ?? "topic";
      if (colorBy === "topic") {
        continue;
      }
      const raw =
        colorBy === "speed"
          ? speedValues(store, config.units)
          : sampleAt(pathSamples.stores.get(style?.colorPath ?? ""), store);
      const range = valueRange(raw, style?.colorMin, style?.colorMax);
      if (!range) {
        continue;
      }
      const reverse = style?.colorReverse === true;
      const unit = colorBy === "speed" ? ` ${speedUnitLabel(config.units)}` : "";
      values.set(topic, { values: raw, range, reverse, unit });
      legendList.push({
        topic,
        title:
          colorBy === "speed"
            ? `Speed (${speedUnitLabel(config.units)})`
            : (style?.colorPath ?? ""),
        range,
        reverse,
      });
    }
    return { colorValues: values, legends: legendList };
  }, [config.topicStyles, config.units, pathSamples, visibleTracks]);

  const currentMessages = useMemo(
    () => [...placed.nav.values()].flat().filter((m) => enabledNames.has(m.topic)),
    [enabledNames, placed.nav],
  );
  const geoMessages = useMemo(
    () => [...currentGeo.values(), ...placed.paths].filter((m) => enabledNames.has(m.topic)),
    [currentGeo, enabledNames, placed.paths],
  );

  const headings = useMemo(() => {
    const result = new Map<string, number>();
    for (const [topic, messages] of placed.nav) {
      const current = messages[messages.length - 1];
      if (!current) {
        continue;
      }
      const style = config.topicStyles[topic];
      if (style?.headingPath) {
        // Without a value there is no arrow: the direction of travel could be wrong and look right
        const samples = pathSamples.stores.get(style.headingPath);
        const at = samples
          ? upperBound(samples.columns.time, 0, samples.length, eventTimeSec(current)) - 1
          : -1;
        const measured =
          samples && at >= 0
            ? toCompassDegrees(samples.columns.value[at]!, style.headingFormat ?? "yaw-rad")
            : undefined;
        if (measured != undefined) {
          result.set(topic, measured);
        }
        continue;
      }
      const store = placedTracks.get(topic);
      const end = store
        ? upperBound(store.columns.time, 0, store.length, eventTimeSec(current))
        : 0;
      const heading = store ? headingFromTrack(store, end, lngLatOf(current)) : undefined;
      if (heading != undefined) {
        result.set(topic, heading);
      }
    }
    return result;
  }, [config.topicStyles, pathSamples, placed.nav, placedTracks]);

  // Refs for event handlers, which map feature indices back to messages.
  const currentRef = useLatest(currentMessages);
  const geoRef = useLatest(geoMessages);
  const visibleTracksRef = useLatest(visibleTracks);
  const colorsRef = useLatest(colors);
  const legendsRef = useLatest(legends);
  const mapRef = useLatest(map);

  /** Reads a recorded topic's track again for a download, as only part of it was kept. */
  const readWholeTrack = useCallback(
    async (topic: string, color: string): Promise<ExportTrack> => {
      const store = tracksRef.current.get(topic)!;
      const { version } = store;
      const untilSec = store.columns.time[store.length - 1]!;
      const schemaName = navTopicsRef.current.find(({ name }) => name === topic)?.schemaName;
      const link = placedRef.current.get(topic)?.link;
      const notice = enqueueSnackbar(`Reading all positions of ${topic} for the download…`, {
        variant: "info",
        persist: true,
      });
      const track = await new Promise<ExportTrack>((resolve, reject) => {
        const read = { isRecorded: false };
        context.unstable_subscribeMessageRange({
          topic,
          convertTo: schemaName,
          rethrowErrors: true,
          onNewRangeIterator: async (iterator) => {
            read.isRecorded = true;
            await recordingToExport(iterator, {
              name: topic,
              color,
              untilSec,
              place: link && ((event) => placeFix(event, link)),
            }).then(resolve, reject);
          },
        });
        if (!read.isRecorded) {
          reject(new Error(`${topic} is no longer in the data source`));
        }
      }).finally(() => {
        closeSnackbar(notice);
      });
      if (tracksRef.current.get(topic) !== store || store.version !== version) {
        throw new Error(`${topic} changed while it was read`);
      }
      return track;
    },
    [context, navTopicsRef],
  );

  const exportSource = useMemo(
    (): MapExportSource => ({
      isLoading: () => trackReadsRef.current.size > 0 || isPlacingRef.current,
      isEmpty: () => visibleTracksRef.current.length === 0 && geoRef.current.length === 0,
      read: async () => {
        const colorOf = (topic: string) => colorsRef.current.get(topic) ?? lineColors[0]!;
        const features = geoRef.current.flatMap((m) => geoJsonToExport(m, colorOf(m.topic)));
        const thinnedTopics: string[] = [];
        const reads = visibleTracksRef.current.map(async (store) => {
          const { topic } = store;
          if (tracksRef.current.get(topic)?.isThinned !== true) {
            return trackToExport(store, colorOf(topic));
          }
          if (rangeTopicsRef.current.has(topic)) {
            return await readWholeTrack(topic, colorOf(topic));
          }
          thinnedTopics.push(topic);
          return trackToExport(store, colorOf(topic));
        });
        return { data: { tracks: await Promise.all(reads), features }, thinnedTopics };
      },
      toPng: async () => {
        if (!mapRef.current) {
          throw new Error("The map is closed");
        }
        return await mapToPng(
          mapRef.current,
          legendsRef.current.map(({ topic, title, range, reverse }) => ({
            title: `${topic} · ${title}`,
            range,
            colors: reverse ? LEGEND_GRADIENT.toReversed() : LEGEND_GRADIENT,
          })),
        );
      },
    }),
    [colorsRef, geoRef, isPlacingRef, legendsRef, mapRef, readWholeTrack, visibleTracksRef],
  );

  // --- Map --------------------------------------------------------------------------------

  const setOverlay = useCallback(
    (id: OverlaySource, data: FeatureCollection) => {
      overlayData.current[id] = data;
      void map?.getSource<GeoJSONSource>(id)?.setData(data);
    },
    [map],
  );

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const initial = viewRef.current;
    const instance = new MapLibreMap({
      container,
      transformRequest,
      style: { version: 8, sources: {}, layers: [] },
      center: initial.center ? [initial.center.lon, initial.center.lat] : [0, 20],
      zoom: initial.zoomLevel ?? (initial.center ? 16 : 1.5),
      bearing: initial.bearing ?? 0,
      pitch: initial.pitch ?? 0,
      maxPitch: 85,
      attributionControl: false,
      trackResize: false,
      // Label fades ask for a repaint on every display frame after each move; while following,
      // the map moves with every position, so it would never stop redrawing
      fadeDuration: 0,
    });
    instance.addControl(new AutoHideAttributionControl(), "bottom-right");

    instance.on("styleimagemissing", (event) => {
      if (event.id === ARROW_IMAGE && !instance.hasImage(ARROW_IMAGE)) {
        instance.addImage(ARROW_IMAGE, createArrowImage(), {
          sdf: true,
          pixelRatio: 2,
        });
      }
    });
    // A full style reload recreates the overlay sources; restore their latest data.
    instance.on("style.load", () => {
      for (const [id, data] of Object.entries(overlayData.current)) {
        void instance.getSource<GeoJSONSource>(id)?.setData(data);
      }
    });
    instance.on("movestart", (event) => {
      if ("originalEvent" in event && event.originalEvent) {
        didInitialFitRef.current = true;
      }
    });
    instance.on("moveend", (event) => {
      const center = instance.getCenter();
      viewRef.current = {
        center: { lat: center.lat, lon: center.lng },
        zoomLevel: instance.getZoom(),
        bearing: instance.getBearing(),
        pitch: instance.getPitch(),
      };
      if (shouldSaveView(event, configRef.current)) {
        context.saveState(viewRef.current);
      }
    });

    // Resizing clears the WebGL canvas; redraw in the same frame or the cleared (black)
    // canvas is painted until MapLibre's next render. Unthrottled, unlike MapLibre's own
    // observer (disabled via trackResize), so the map follows a panel drag every frame.
    const Observer = container.ownerDocument.defaultView?.ResizeObserver ?? ResizeObserver;
    const observer = new Observer(() => {
      instance.resize().redraw();
    });
    observer.observe(container);
    const follow = new FollowCamera(instance, {
      onPause: () => {
        setIsFollowPaused(true);
      },
      onResume: () => {
        setIsFollowPaused(false);
      },
    });
    setFollowCamera(follow);
    setMap(instance);
    return () => {
      observer.disconnect();
      follow.dispose();
      instance.remove();
      setFollowCamera(undefined);
      setMap(undefined);
    };
  }, [configRef, context]);

  // Custom URL fields update on every keystroke; only use URLs once they stop changing so
  // half-typed URLs aren't fetched. Other layer settings (sliders, toggles) apply immediately.
  const customUrls = config.layers.map((layer) => layer.custom?.url ?? "").join("\n");
  const [settledUrls] = useDebounce(customUrls, 400);
  const urlsSettled = customUrls === settledUrls;

  // Compose and apply the style. MapLibre diffs it against the current one.
  useEffect(() => {
    if (!map || !urlsSettled) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      map.setStyle(
        composeStyle({
          layers: config.layers,
          vectorStyles,
          geoTiffs,
          geodata: new Map([...geodata].map(([url, { features }]) => [url, features])),
          projection: config.projection,
          overlay: overlayStyle(overlayData.current),
        }),
        { diff: true },
      );
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [config.layers, config.projection, geodata, geoTiffs, map, urlsSettled, vectorStyles]);

  // Load vector styles, GeoTIFFs and geodata files referenced by layers. Each URL loads once with its own
  // controller, aborted only when no layer references the URL any more, so unrelated setting
  // changes (e.g. an opacity slider) never restart a download.
  const loadsRef = useRef(new Map<string, AbortController>());
  const loadedRef = useLatest({ vectorStyles, geoTiffs, geodata, sourceErrors });
  useEffect(() => {
    if (!urlsSettled) {
      return;
    }
    const loads = loadsRef.current;
    const wanted = new Map<string, "vector" | "geotiff" | "geodata">();
    for (const layer of config.layers) {
      const params = resolveSource(layer);
      if (
        params &&
        (params.kind === "vector" || params.kind === "geotiff" || params.kind === "geodata") &&
        !validateSourceUrl(params)
      ) {
        wanted.set(params.url, params.kind);
      }
    }

    for (const [url, controller] of loads) {
      if (!wanted.has(url)) {
        controller.abort();
        loads.delete(url);
      }
    }
    // Close files that no layer uses any more.
    setGeoTiffs((prev) => {
      const unused = [...prev].filter(([url]) => !wanted.has(url));
      if (unused.length === 0) {
        return prev;
      }
      const next = new Map(prev);
      for (const [url, geoTiff] of unused) {
        geoTiff.dispose();
        next.delete(url);
      }
      return next;
    });

    setGeodata((prev) => {
      const used = [...prev].filter(([url]) => wanted.has(url));
      return used.length === prev.size ? prev : new Map(used);
    });

    const loaded = loadedRef.current;
    for (const [url, kind] of wanted) {
      const have = {
        vector: loaded.vectorStyles,
        geotiff: loaded.geoTiffs,
        geodata: loaded.geodata,
      }[kind].has(url);
      // A failed URL is retried once it is changed (its error is shown on the layer).
      if (have || loads.has(url) || loaded.sourceErrors.has(url)) {
        continue;
      }
      const controller = new AbortController();
      loads.set(url, controller);
      const settle = () => {
        if (loads.get(url) === controller) {
          loads.delete(url);
        }
      };
      const done = () => {
        settle();
        rememberWorkingSource((_id, p) => p.url === url);
      };
      const fail = (error: unknown) => {
        settle();
        if (!controller.signal.aborted) {
          setSourceErrors((prev) => new Map(prev).set(url, toError(error).message));
          if (!navigator.onLine) {
            setIsIncomplete(true);
          }
        }
      };
      if (kind === "vector") {
        fetchVectorStyle(url, controller.signal).then((style) => {
          setVectorStyles((prev) => new Map(prev).set(url, style));
          done();
        }, fail);
      } else if (kind === "geodata") {
        loadGeodata(url, controller.signal).then((data) => {
          if (!controller.signal.aborted) {
            setGeodata((prev) => new Map(prev).set(url, data));
            done();
          }
        }, fail);
      } else {
        loadGeoTiff(url, controller.signal).then((geoTiff) => {
          if (controller.signal.aborted) {
            geoTiff.dispose();
            return;
          }
          setGeoTiffs((prev) => new Map(prev).set(url, geoTiff));
          done();
        }, fail);
      }
    }
  }, [config.layers, loadedRef, rememberWorkingSource, retries, urlsSettled]);

  // On unmount: stop downloads and close files.
  const geoTiffsRef = useLatest(geoTiffs);
  useEffect(
    () => () => {
      for (const controller of loadsRef.current.values()) {
        controller.abort();
      }
      for (const geoTiff of geoTiffsRef.current.values()) {
        geoTiff.dispose();
      }
    },
    [geoTiffsRef],
  );

  useEffect(() => {
    if (!map) {
      return;
    }
    return followConnection(map, (state) => {
      setIsIncomplete(state === "incomplete");
      if (state === "online") {
        setSourceErrors(new Map());
        setRetries((count) => count + 1);
      }
    });
  }, [map]);

  // Tile sources: remember them once a tile loads; report errors only if none ever loaded.
  useEffect(() => {
    if (!map) {
      return;
    }
    const loaded = new Set<string>();
    const urlOfSource = (sourceId: string) => {
      const layer = configRef.current.layers.find((l) => sourceId.startsWith(l.id));
      return layer ? resolveSource(layer)?.url : undefined;
    };
    const onData = (event: { dataType: string; sourceId?: string; tile?: unknown }) => {
      const { sourceId } = event;
      if (
        event.dataType !== "source" ||
        !sourceId ||
        event.tile == undefined ||
        loaded.has(sourceId)
      ) {
        return;
      }
      loaded.add(sourceId);
      const url = urlOfSource(sourceId);
      rememberWorkingSource((id) => sourceId.startsWith(id));
      if (url) {
        setSourceErrors((prev) =>
          prev.has(url) ? new Map([...prev].filter(([k]) => k !== url)) : prev,
        );
      }
    };
    const onError = (event: { error?: { message?: string }; sourceId?: string }) => {
      if (!event.sourceId) {
        // Listening to "error" stops MapLibre's own logging, so keep non-tile errors visible.
        log.warn("Map error:", event.error?.message ?? event.error);
        return;
      }
      if (loaded.has(event.sourceId) || event.sourceId.startsWith("lb:")) {
        return;
      }
      const url = urlOfSource(event.sourceId);
      if (url) {
        setSourceErrors((prev) =>
          new Map(prev).set(url, event.error?.message ?? "Failed to load tiles"),
        );
      }
    };
    map.on("data", onData);
    map.on("error", onError);
    return () => {
      map.off("data", onData);
      map.off("error", onError);
    };
  }, [configRef, map, rememberWorkingSource]);

  // Interaction settings and controls.
  useEffect(() => {
    if (!map) {
      return;
    }
    if (config.allowRotation) {
      map.dragRotate.enable();
      map.touchZoomRotate.enableRotation();
      map.touchPitch.enable();
    } else {
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      map.touchPitch.disable();
      if (config.followMode !== "heading" || !config.followTopic) {
        map.easeTo({ bearing: 0, pitch: 0 });
      }
    }
  }, [config.allowRotation, config.followMode, config.followTopic, map]);

  useEffect(() => {
    if (!map || !config.showScale) {
      return;
    }
    const scale = new ScaleControl({ unit: config.units, maxWidth: 120 });
    map.addControl(scale, "bottom-left");
    return () => {
      // The map may already be removed when the panel unmounts.
      if (map.hasControl(scale)) {
        map.removeControl(scale);
      }
    };
  }, [config.showScale, config.units, map]);

  // --- Overlay data -----------------------------------------------------------------------

  // Thin the track for the current view: redone after the map moves, not during.
  const [thinView, setThinView] = useState<ThinView>();
  useEffect(() => {
    if (!map) {
      return;
    }
    const update = () => {
      const b = map.getBounds();
      const bounds = {
        west: b.getWest(),
        east: b.getEast(),
        south: b.getSouth(),
        north: b.getNorth(),
      };
      const zoom = map.getZoom();
      // Keep the thinned track (and skip its upload) while it still covers the view.
      setThinView((prev) =>
        prev && thinViewCovers(prev, zoom, bounds) ? prev : thinViewFor(zoom, bounds),
      );
    };
    update();
    map.on("moveend", update);
    map.on("resize", update);
    return () => {
      map.off("moveend", update);
      map.off("resize", update);
    };
  }, [map]);

  // Each topic's last thinning: a live flush that only appended fixes thins just those
  const thinCache = useRef(
    new WeakMap<
      TrackStore,
      { version: number; view: ThinView; minPixels: number; budget: number; result: ThinnedTrack }
    >(),
  );
  const thinned = useMemo(() => {
    if (!thinView) {
      return [];
    }
    // Hidden histories take no share of the budget.
    const drawn = visibleTracks.filter(
      (store) => (config.topicStyles[store.topic]?.history ?? "points") !== "none",
    );
    const budget = TRACK_POINT_BUDGET / Math.max(1, drawn.length);
    return drawn.map((store) => {
      const style = config.topicStyles[store.topic] ?? {};
      const history = style.history ?? "points";
      // Points overlap heavily at half their radius apart; lines only need a pixel.
      const minPixels =
        history === "line" ? 1 : Math.max(1, (style.pointSize ?? DEFAULT_POINT_SIZE) / 2);
      const options = { ...thinView, minPixels, budget };
      const cached = thinCache.current.get(store);
      const result =
        cached?.version === store.version &&
        cached.view === thinView &&
        cached.minPixels === minPixels &&
        cached.budget === budget &&
        cached.result.length <= store.length
          ? extendThinnedTrack(store, cached.result, options)
          : thinTrack(store, options);
      thinCache.current.set(store, {
        version: store.version,
        view: thinView,
        minPixels,
        budget,
        result,
      });
      return {
        store,
        style,
        version: store.version,
        length: store.length,
        tailReplacements: store.tailReplacements,
        indices: result.indices,
        runs: result.runs,
      };
    });
  }, [config.topicStyles, thinView, visibleTracks]);

  const drawnTracks = useMemo(
    () =>
      filterMap(thinned, (track): DrawnTrack | undefined => {
        const color = colors.get(track.store.topic);
        return color == undefined
          ? undefined
          : { ...track, color, colorScale: colorValues.get(track.store.topic) };
      }),
    [colorValues, colors, thinned],
  );
  // Trails change on every playback tick, so they have sources of their own: whole tracks are only
  // sent to the map again when they change.
  const wholeTracks = useMemo(
    () => drawnTracks.filter(({ style }) => style.trailSeconds == undefined),
    [drawnTracks],
  );
  const trailTracks = useMemo(
    () => drawnTracks.filter(({ style }) => style.trailSeconds != undefined),
    [drawnTracks],
  );
  const trails = useMemo(
    () =>
      trailTime == undefined
        ? []
        : trailTracks.map((track) => cutToTrail(track, trailTime, track.style.trailSeconds!)),
    [trailTime, trailTracks],
  );
  const trackGenerations = useRef<TrackGenerations>({ next: 1, tracks: new Map() });
  useTrackOverlay(wholeTracks, OVERLAY.track, OVERLAY.trackLine, trackGenerations, setOverlay);
  useTrackOverlay(trails, OVERLAY.trail, OVERLAY.trailLine, trackGenerations, setOverlay);

  useEffect(() => {
    const { markers, accuracy } = currentFeatures(
      currentMessages,
      colors,
      config.topicStyles,
      headings,
    );
    setOverlay(OVERLAY.current, markers);
    setOverlay(OVERLAY.accuracy, accuracy);
  }, [colors, config.topicStyles, currentMessages, headings, setOverlay]);

  useEffect(() => {
    setOverlay(OVERLAY.geojson, geoJsonFeatures(geoMessages, colors));
  }, [colors, geoMessages, setOverlay]);

  // Marker for the hovered time (e.g. from a plot) on any track.
  useEffect(() => {
    let best: { store: TrackStore; index: number } | undefined;
    if (previewTime != undefined) {
      for (const store of visibleTracks) {
        const { time } = store.columns;
        const index = upperBound(time, 0, store.length, previewTime) - 1;
        if (index >= 0 && (!best || time[index]! > best.store.columns.time[best.index]!)) {
          best = { store, index };
        }
      }
    }
    const base = best ? colors.get(best.store.topic) : undefined;
    setOverlay(OVERLAY.preview, {
      type: "FeatureCollection",
      features:
        best && base
          ? [
              {
                type: "Feature",
                geometry: { type: "Point", coordinates: best.store.lngLat(best.index) },
                properties: {
                  c: darkColor(base),
                  r: config.topicStyles[best.store.topic]?.pointSize ?? DEFAULT_POINT_SIZE,
                },
              },
            ]
          : [],
    });
  }, [colors, config.topicStyles, previewTime, setOverlay, visibleTracks]);

  const saveMeasurements = useCallback((measurements: Config["measurements"]) => {
    // Only starting to draw, or undoing all of it, leaves the layout as it was
    setConfig((prev) =>
      _.isEqual(prev.measurements, measurements) ? prev : { ...prev, measurements },
    );
  }, []);

  const setMeasureData = useCallback(
    (data: FeatureCollection) => {
      setOverlay(OVERLAY.measure, data);
    },
    [setOverlay],
  );

  const shownFiles = useMemo(
    () =>
      filterMap(config.layers, (layer) =>
        layer.visible ? geodata.get(resolveSource(layer)?.url ?? "") : undefined,
      ),
    [config.layers, geodata],
  );
  const shownFilesRef = useLatest(shownFiles);

  // --- Camera -----------------------------------------------------------------------------

  const dataBounds = useCallback((): LngLatBounds | undefined => {
    const bounds = new LngLatBounds();
    for (const store of visibleTracksRef.current) {
      const { lon, lat } = store.columns;
      for (let i = 0; i < store.length; i++) {
        bounds.extend([lon[i]!, lat[i]!]);
      }
    }
    for (const message of currentRef.current) {
      bounds.extend(lngLatOf(message));
    }
    for (const feature of overlayData.current[OVERLAY.geojson].features) {
      if (feature.geometry.type !== "GeometryCollection") {
        extendWithCoordinates(bounds, feature.geometry.coordinates);
      }
    }
    if (bounds.isEmpty()) {
      for (const [southWest, northEast] of shownFilesRef.current.map((file) => file.bounds)) {
        bounds.extend(southWest).extend(northEast);
      }
    }
    return bounds.isEmpty() ? undefined : bounds;
  }, [currentRef, shownFilesRef, visibleTracksRef]);

  const fitTo = useCallback(
    (bounds: LngLatBounds, duration: number) => {
      // Fit as if looking straight down, then keep the user's tilt: fitting at a steep pitch
      // zooms in far too much.
      const camera = map?.cameraForBounds(bounds, {
        padding: FIT_PADDING_PX,
        maxZoom: 18,
        bearing: map.getBearing(),
        pitch: 0,
      });
      if (camera) {
        map?.easeTo({ ...camera, pitch: map.getPitch(), duration });
      }
    },
    [map],
  );

  const fitToData = useCallback(
    (duration = 600) => {
      const bounds = dataBounds();
      if (bounds) {
        fitTo(bounds, duration);
      }
    },
    [dataBounds, fitTo],
  );

  const pauseFollowing = useCallback(() => {
    if (configRef.current.followTopic !== "") {
      followCamera?.pause();
    }
  }, [configRef, followCamera]);

  const openAttemptRef = useRef(0);
  const openFile = useCallback(() => {
    const attempt = ++openAttemptRef.current;
    const open = async () => {
      const [picked] = await showOpenFilePicker({
        types: [{ description: "Geodata", accept: { "application/geo+json": GEODATA_EXTENSIONS } }],
      });
      if (!picked) {
        return;
      }
      const { name } = picked.file;
      const { url, geodata: opened } = await openGeodataFile(picked.file);
      setGeodata((prev) => new Map(prev).set(url, opened));
      setSourceErrors((prev) => new Map([...prev].filter(([failed]) => failed !== url)));
      // Opening a file again shows the layer it has already
      setConfig((prev) => ({
        ...prev,
        layers: prev.layers.some(({ custom }) => custom?.url === url)
          ? prev.layers.map((layer) =>
              layer.custom?.url === url ? { ...layer, visible: true } : layer,
            )
          : [
              {
                id: randomUUID(),
                source: "custom",
                custom: { kind: "geodata", url },
                label: name,
                visible: true,
                opacity: 1,
              },
              ...prev.layers,
            ],
      }));
      didInitialFitRef.current = true;
      pauseFollowing();
      fitTo(new LngLatBounds(...opened.bounds), 600);
    };
    setOpenFileError(undefined);
    open().catch((error: unknown) => {
      // A slow file must not report over the one opened after it
      if (attempt === openAttemptRef.current) {
        setOpenFileError(toError(error).message);
      }
    });
  }, [fitTo, pauseFollowing]);

  // First data without a saved view: frame it, re-fitting while the recording streams in,
  // until the user takes over or loading settles.
  const firstDataAtRef = useRef<number>(undefined);
  const dataSize =
    _.sumBy(visibleTracks, (store) => store.length) + currentMessages.length + geoMessages.length;
  useEffect(() => {
    if (!map || dataSize === 0 || didInitialFitRef.current) {
      return;
    }
    firstDataAtRef.current ??= Date.now();
    if (Date.now() - firstDataAtRef.current > 3000) {
      didInitialFitRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      if (!didInitialFitRef.current) {
        fitToData(0);
      }
    }, 150);
    return () => {
      clearTimeout(timer);
    };
  }, [dataSize, fitToData, map]);

  const goTo = useCallback(
    (center: [number, number]) => {
      didInitialFitRef.current = true;
      // Before the jump, as following holds the center on its topic
      pauseFollowing();
      map?.jumpTo({ center, zoom: Math.max(map.getZoom(), GO_TO_MIN_ZOOM) });
    },
    [map, pauseFollowing],
  );

  // Follow a topic.
  useEffect(() => {
    const current = config.followTopic ? placed.nav.get(config.followTopic)?.at(-1) : undefined;
    const heading = headings.get(config.followTopic);
    const target = current && {
      center: lngLatOf(current),
      ...(config.followMode === "heading"
        ? heading != undefined && { bearing: heading }
        : // Back from heading up: the map can't be turned north by hand
          !config.allowRotation && { bearing: 0, pitch: 0 }),
    };
    followCamera?.setTarget(target, { isSmooth: config.smoothFollow });
  }, [
    config.allowRotation,
    config.followMode,
    config.followTopic,
    config.smoothFollow,
    followCamera,
    headings,
    placed.nav,
  ]);
  // Choosing what or how to follow asks to see it
  useEffect(() => {
    followCamera?.resume();
  }, [config.followMode, config.followTopic, followCamera]);

  const zoomToData = useCallback(() => {
    pauseFollowing();
    fitToData();
  }, [fitToData, pauseFollowing]);

  // --- Hover and click --------------------------------------------------------------------

  useEffect(() => {
    if (!map) {
      return;
    }
    const popup = new Popup({
      closeButton: false,
      closeOnClick: false,
      // Hover must not take focus from wherever the user is typing.
      focusAfterOpen: false,
      offset: 10,
      maxWidth: "280px",
    });
    // What the popup shows; `pinned` once a click on a stack made its rows clickable.
    let hovered: readonly Hit[] = [];
    let pinned = false;

    const pick = (event: MapMouseEvent): Hit[][] => {
      // Most specific first: a track point inside a GeoJSON area should win over the area.
      const priority: string[] = [
        ...INTERACTIVE_LAYERS.current,
        ...INTERACTIVE_LAYERS.track,
        ...INTERACTIVE_LAYERS.geojson.slice().reverse(),
      ];
      const layers = priority.filter((id) => map.getLayer(id) != undefined);
      // A few pixels of slack makes small points easy to hover.
      const { x, y } = event.point;
      const features = map.queryRenderedFeatures(
        [
          [x - 4, y - 4],
          [x + 4, y + 4],
        ],
        { layers },
      );
      const sorted = _.sortBy(features, (feature) => priority.indexOf(feature.layer.id));
      // A pixel in degrees of latitude, for the fixes a drawn track point stands for.
      const { lng, lat } = event.lngLat;
      const edge = map.unproject([x + 1, y]);
      const pixel = Math.hypot((edge.lng - lng) * Math.cos((lat * Math.PI) / 180), edge.lat - lat);
      // Drawn points of a track stand for overlapping runs of fixes: merged into passes below.
      const stacks = new Map<DrawnTrack, [number, number][]>();
      const hits: Hit[] = [];
      for (const feature of sorted) {
        const index: unknown = feature.properties.i;
        if (typeof index !== "number") {
          continue;
        }
        if ((INTERACTIVE_LAYERS.track as readonly string[]).includes(feature.layer.id)) {
          const generation: unknown = feature.properties.g;
          const { k } = feature.properties;
          const generationTracks =
            typeof generation === "number"
              ? trackGenerations.current.tracks.get(generation)
              : undefined;
          const drawn = typeof k === "number" ? generationTracks?.[k] : undefined;
          // Another drawn point's scan already found this one: skip scanning again.
          if (drawn && stacks.get(drawn)?.some(([a, b]) => a <= index && index <= b) === true) {
            continue;
          }
          const size: unknown = feature.properties.r;
          const found = resolveTrackFix(
            generationTracks,
            k,
            index,
            [lng, lat],
            // Hit where its drawn circle meets the slack box: the box's corners plus the circle.
            pixel * (6 + (typeof size === "number" ? size : 0)),
          );
          if (found) {
            const runs = stacks.get(found.track) ?? [];
            pushAll(runs, found.runs);
            stacks.set(found.track, runs);
          }
        } else {
          const hit = toHit(feature, index);
          if (hit) {
            hits.push(hit);
          }
        }
      }
      const passes = [...stacks].flatMap(([track, runs]) =>
        fixPasses(runs).map((pass) => ({ track, pass })),
      );
      // By topic: features of one layer come in no particular order, and the list shouldn't jump.
      const trackHits = _.sortBy(
        passes.map(({ track, pass }) => trackHit(track, pass.first)),
        (hit) => hit.message.topic,
      );
      // A current marker is the newest fix of its track: the pass holding it lists it already.
      const listed = ({ message }: Hit) => {
        const t = toSec(message.receiveTime);
        return passes.some(({ track: { store }, pass }) => {
          const { time } = store.columns;
          return store.topic === message.topic && time[pass.first]! <= t && t <= time[pass.last]!;
        });
      };
      // Hits other than track ones are current markers, then GeoJSON features (by priority).
      const [current, geo] = _.partition(
        _.sortBy(hits, (hit) => hit.message.topic),
        (hit) => hit.kind === "nav",
      );
      return groupHitsByTopic([...current.filter((hit) => !listed(hit)), ...trackHits, ...geo]);
    };

    // A pass by where it starts: that doesn't change as the cursor moves over it.
    const trackHit = ({ store, colorScale: colored }: DrawnTrack, fix: number): NavHit => {
      const value = colored?.values[fix];
      return {
        kind: "nav",
        // The fix, not the overlay: the popup and preview time stay put across redraws.
        id: trackFixKey(store, fix),
        message: store.message(fix),
        value:
          colored && value != undefined && isFinite(value)
            ? `${Number(value.toPrecision(4))}${colored.unit}`
            : undefined,
      };
    };

    const toHit = (feature: MapGeoJSONFeature, index: number): Hit | undefined => {
      if ((INTERACTIVE_LAYERS.current as readonly string[]).includes(feature.layer.id)) {
        const message = currentRef.current[index];
        return message ? { kind: "nav", id: message, message } : undefined;
      }
      const message = geoRef.current[index];
      const name: unknown = feature.properties.name;
      return message
        ? {
            kind: "geojson",
            id: message,
            message,
            name: typeof name === "string" && name ? name : undefined,
          }
        : undefined;
    };

    // Names of a file's features, where no topic has anything to show
    const filePopup = new Popup({
      closeButton: false,
      closeOnClick: false,
      focusAfterOpen: false,
      offset: 10,
      maxWidth: "280px",
    });
    const showFileName = ({ point: { x, y }, lngLat }: MapMouseEvent) => {
      const layers = geodataLayerIds(configRef.current.layers).filter((id) => map.getLayer(id));
      const [name] =
        layers.length > 0
          ? filterMap(
              map.queryRenderedFeatures(
                [
                  [x - 4, y - 4],
                  [x + 4, y + 4],
                ],
                { layers },
              ),
              ({ properties }): unknown => properties.name,
            )
          : [];
      if (typeof name === "string") {
        filePopup.setLngLat(lngLat).setText(name).addTo(map);
      } else {
        filePopup.remove();
      }
    };

    const clear = () => {
      if (hovered.length > 0) {
        hovered = [];
        pinned = false;
        popup.removeClassName("pinned");
        popup.remove();
        map.getCanvas().style.cursor = "";
        context.setPreviewTime(undefined);
      }
    };

    const show = (groups: readonly Hit[][], at: MapMouseEvent["lngLat"]) => {
      const hits = groups.flat();
      popup.setLngLat(at);
      // Same hits as shown: keep the DOM, so the popup doesn't flicker as the cursor moves.
      if (hits.length === hovered.length && hits.every((hit, i) => hit.id === hovered[i]!.id)) {
        return;
      }
      hovered = hits;
      const content =
        hits.length === 1
          ? hitContent(hits[0]!, timezoneRef.current)
          : hitsContent(
              groups,
              (message) => context.seekPlayback?.(message.receiveTime),
              timezoneRef.current,
            );
      popup.setDOMContent(content).addTo(map);
      context.setPreviewTime(eventTimeSec(hits[0]!.message));
    };

    const onMove = (event: MapMouseEvent) => {
      if (measuringRef.current) {
        clear();
        filePopup.remove();
        return;
      }
      if (pinned) {
        return;
      }
      const groups = pick(event);
      if (groups.length === 0) {
        clear();
        showFileName(event);
        return;
      }
      filePopup.remove();
      map.getCanvas().style.cursor = "pointer";
      show(groups, event.lngLat);
    };
    const onClick = (event: MapMouseEvent) => {
      if (measuringRef.current) {
        return;
      }
      // Rows of a pinned popup handle their own clicks.
      if (
        event.originalEvent.target instanceof Node &&
        popup.isOpen() &&
        popup.getElement().contains(event.originalEvent.target)
      ) {
        return;
      }
      if (pinned) {
        clear();
      }
      const groups = pick(event);
      const hits = groups.flat();
      if (hits.length === 1) {
        context.seekPlayback?.(hits[0]!.message.receiveTime);
      } else if (hits.length > 1) {
        // A stack: keep its list open so a row can be picked.
        show(groups, event.lngLat);
        pinned = true;
        popup.addClassName("pinned");
      }
    };
    // Leaving the canvas into a pinned popup keeps it.
    const onLeave = () => {
      if (!pinned) {
        clear();
      }
      filePopup.remove();
    };

    map.on("mousemove", onMove);
    map.on("click", onClick);
    map.getCanvas().addEventListener("mouseleave", onLeave);
    return () => {
      map.off("mousemove", onMove);
      map.off("click", onClick);
      map.getCanvas().removeEventListener("mouseleave", onLeave);
      popup.remove();
      filePopup.remove();
    };
  }, [configRef, context, currentRef, geoRef, map]);

  // --- Render -----------------------------------------------------------------------------

  const [unplaced] = filterMap([...placements], ([topic, { problem }]) =>
    problem != undefined ? { topic, problem } : undefined,
  );
  const placementProblem = unplaced && `Can't place ${unplaced.topic}: ${unplaced.problem}`;

  return (
    <ThemeProvider isDark={colorScheme === "dark"}>
      <MapFrame containerRef={containerRef}>
        {map && (
          <MapToolbar
            map={map}
            units={config.units}
            showCoordinates={config.showCoordinates}
            setMeasureData={setMeasureData}
            measuringRef={measuringRef}
            exportSource={exportSource}
            onGoTo={goTo}
            onOpenFile={openFile}
            onFitToData={dataSize > 0 || shownFiles.length > 0 ? zoomToData : undefined}
            savedMeasurements={config.measurements}
            saveMeasurements={saveMeasurements}
            bottomLeft={
              isFollowPaused || legends.length > 0 ? (
                <>
                  {isFollowPaused && <RecenterButton onClick={() => followCamera?.resume()} />}
                  {legends.length > 0 && <ColorLegends legends={legends} />}
                </>
              ) : undefined
            }
          />
        )}
        {openFileError != undefined ? (
          <MapNotice
            onClose={() => {
              setOpenFileError(undefined);
            }}
          >
            {`Could not open the file: ${openFileError}`}
          </MapNotice>
        ) : isIncomplete ? (
          <MapNotice>Offline: only map areas seen before are shown</MapNotice>
        ) : placementProblem != undefined ? (
          <MapNotice>{placementProblem}</MapNotice>
        ) : (
          eligibleTopics.length === 0 &&
          shownFiles.length === 0 && <MapNotice>No GPS, GeoJSON, odometry or path topics</MapNotice>
        )}
      </MapFrame>
    </ThemeProvider>
  );
}

export default MapPanel;
