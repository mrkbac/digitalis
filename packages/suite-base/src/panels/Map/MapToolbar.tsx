// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Divider, IconButton, Paper, Tooltip, Typography } from "@mui/material";
import type { FeatureCollection } from "geojson";
import { Marker } from "maplibre-gl";
import type {
  IControl,
  Map as MapLibreMap,
  MapMouseEvent,
  MapTouchEvent,
  PointLike,
} from "maplibre-gl";
import { RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { useLatest } from "@digitalis/hooks";
import OverlayToolbar, {
  OverlayToolGroup,
  useIsShorterThan,
} from "@digitalis/suite-base/components/OverlayToolbar";
import {
  PanelButton,
  PanelIconButton,
  usePanelButtonTitle,
} from "@digitalis/suite-base/components/PanelButton";
import {
  PanelContextMenu,
  type PanelContextMenuItem,
} from "@digitalis/suite-base/components/PanelContextMenu";
import { PANEL_FLOATING_TOOLBAR_HEIGHT } from "@digitalis/suite-base/components/PanelToolbar/constants";
import { useLocalStorage } from "@digitalis/suite-base/hooks/useLocalStorage";
import clipboard from "@digitalis/suite-base/util/clipboard";
import { findShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";
import type { ContextPress } from "@digitalis/suite-base/util/listenForContextPress";
import { customTypography, fontWeight, overlay, radius as cornerRadius } from "@digitalis/theme";

import { MAP_BUTTONS } from "./buttons";
import { MEASURE_HANDLE_LAYERS } from "./features";
import {
  bearingDegrees,
  distanceMeters,
  formatArea,
  formatDistance,
  formatElevation,
  LngLat,
  pathLengthMeters,
  plusCode,
  polygonAreaSquareMeters,
  surfaceProfile,
  Units,
} from "./geo";
import {
  angleDegrees,
  compassDirection,
  heightStats,
  measureFeatures,
  MeasureTool,
  TerrainSlope,
  terrainSlope,
  TOOL_RULES,
} from "./measure";
import { MAP_SHORTCUTS } from "./shortcuts";

/** Handles are picked within this many pixels of the pointer. */
const HANDLE_PICK_PX = 8;
/** A fingertip covers more than a mouse pointer, so a touch grabs handles from further away. */
const TOUCH_PICK_PX = 20;

/** Below this panel height the measuring tools fold into one button, so the column fits. */
const FOLD_TOOLS_BELOW_PX = 380;

/** The step-by-step hint shows until the user has made and left one measurement. */
const HINT_SEEN_KEY = "lichtblick.map.measureHintSeen";

const TOOLS: { tool: MeasureTool; button: PanelButton; needsTerrain?: boolean }[] = [
  { tool: "distance", button: MAP_BUTTONS.distance },
  { tool: "height", button: MAP_BUTTONS.height, needsTerrain: true },
  { tool: "angle", button: MAP_BUTTONS.angle },
  { tool: "point", button: MAP_BUTTONS.point },
];

/** Keys that only act on a measurement being drawn. */
const DRAWING_ONLY_SHORTCUTS: ReadonlySet<string> = new Set(["map.finish", "map.deleteLastPoint"]);

/** An overlay icon button titled from its declaration, with a tooltip to the left. */
function OverlayButton(props: {
  button: PanelButton;
  /** Replaces the declared title in the tooltip, e.g. why the button is disabled. */
  tooltip?: (title: string) => string;
  icon?: React.ReactNode;
  disabled?: boolean;
  pressed?: boolean;
  onClick: () => void;
}): React.JSX.Element {
  const { button, tooltip, icon, disabled, pressed, onClick } = props;
  const title = usePanelButtonTitle(button);
  const Icon = button.icon;
  return (
    <Tooltip title={tooltip?.(title) ?? title} placement="left">
      <span>
        <IconButton
          size="small"
          aria-label={title}
          aria-pressed={pressed}
          disabled={disabled}
          onClick={onClick}
        >
          {icon ?? <Icon fontSize="small" />}
        </IconButton>
      </span>
    </Tooltip>
  );
}

const useStyles = makeStyles()((theme) => ({
  topLeft: {
    position: "absolute",
    top: 10,
    left: 10,
    pointerEvents: "none",
  },
  bottomLeft: {
    position: "absolute",
    bottom: 36,
    left: 10,
    // Stay below the panel toolbar; the legends scroll when they don't fit.
    maxHeight: `calc(100% - 46px - ${PANEL_FLOATING_TOOLBAR_HEIGHT})`,
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: theme.spacing(0.5),
    pointerEvents: "none",
  },
  result: {
    padding: theme.spacing(0.75, 1),
    pointerEvents: "auto",
    maxWidth: 280,
  },
  resultActions: {
    display: "flex",
    gap: theme.spacing(0.5),
    marginTop: theme.spacing(0.5),
    marginLeft: theme.spacing(-0.75),
  },
  coordinates: {
    padding: theme.spacing(0.25, 1),
    pointerEvents: "auto",
    cursor: "copy",
    border: 0,
    color: "inherit",
    textAlign: "left",
    "&:focus-visible": {
      outline: `2px solid ${theme.palette.primary.main}`,
    },
    fontFamily: customTypography.fontMonospace,
    fontSize: theme.typography.caption.fontSize,
    fontVariantNumeric: "tabular-nums",
  },
}));

/** Map-anchored labels are plain DOM (MapLibre markers), styled inline. */
function labelElement(text: string): HTMLElement {
  const el = document.createElement("div");
  el.textContent = text;
  Object.assign(el.style, {
    font: "600 11px/1.3 system-ui, sans-serif",
    color: overlay.text,
    background: overlay.background,
    padding: "2px 6px",
    borderRadius: `${cornerRadius.item}px`,
    whiteSpace: "pre",
    textAlign: "center",
    pointerEvents: "none",
  });
  return el;
}

type Props = {
  map: MapLibreMap;
  units: Units;
  showCoordinates: boolean;
  setMeasureData: (data: FeatureCollection) => void;
  /** Set while a measure tool is active, so the panel ignores clicks on data. */
  measuringRef: RefObject<boolean>;
  onFitToData: (() => void) | undefined;
  /** Shown above the cursor coordinates, next to the scale (e.g. color legends). */
  bottomLeft?: React.ReactNode;
};

/** Elevation without the display exaggeration, or undefined without 3D terrain. */
function groundElevation(map: MapLibreMap, point: LngLat): number | undefined {
  const terrain = map.getTerrain();
  const elevation = terrain ? map.queryTerrainElevation(point) : undefined;
  return elevation == undefined ? undefined : elevation / (terrain?.exaggeration ?? 1);
}

function formatHeight(meters: number, units: Units): string {
  const sign = meters > 0 ? "+" : meters < 0 ? "−" : "±";
  return `${sign}${formatElevation(Math.abs(meters), units)}`;
}

function formatSlope(slope: TerrainSlope): string {
  return slope.slopeDegrees < 0.5
    ? "flat"
    : `slope ${slope.slopeDegrees.toFixed(0)}° facing ${compassDirection(slope.aspectDegrees)}`;
}

type Label = { at: LngLat; text: string };
type Summary = { title: string; lines: string[]; labels: Label[] };

function midpoint(a: LngLat, b: LngLat): LngLat {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/** Readouts for the panel and the labels drawn on the map. */
function summarize(
  tool: MeasureTool,
  points: readonly LngLat[],
  shape: "path" | "area",
  units: Units,
  elevationAt: (point: LngLat) => number | undefined,
): Summary {
  const closed = shape === "area";
  const elevations = points.map(elevationAt);
  const known = (values: (number | undefined)[]): values is number[] =>
    values.every((v) => v != undefined);

  switch (tool) {
    case "distance": {
      const path = closed ? [...points, points[0]!] : points;
      const labels: Label[] = [];
      for (let i = 1; i < path.length; i++) {
        const [a, b] = [path[i - 1]!, path[i]!];
        const ea = elevationAt(a);
        const eb = elevationAt(b);
        const flat = formatDistance(distanceMeters(a, b), units);
        labels.push({
          at: midpoint(a, b),
          text:
            ea != undefined && eb != undefined ? `${flat}\n${formatHeight(eb - ea, units)}` : flat,
        });
      }
      const lines: string[] = [];
      let title = "Measure distance or area";
      if (closed) {
        title = `Area ${formatArea(polygonAreaSquareMeters(points), units)}`;
        lines.push(`Perimeter ${formatDistance(pathLengthMeters(path), units)}`);
        labels.push({
          at: [
            points.reduce((sum, p) => sum + p[0], 0) / points.length,
            points.reduce((sum, p) => sum + p[1], 0) / points.length,
          ],
          text: formatArea(polygonAreaSquareMeters(points), units),
        });
      } else if (points.length >= 2) {
        const [from, to] = [points[points.length - 2]!, points[points.length - 1]!];
        title = `Length ${formatDistance(pathLengthMeters(points), units)}`;
        lines.push(
          `Segment ${formatDistance(distanceMeters(from, to), units)} at ${bearingDegrees(from, to).toFixed(1)}°`,
        );
      }
      const profile = path.length >= 2 ? surfaceProfile(path, elevationAt) : undefined;
      if (profile) {
        lines.push(
          `Over terrain ${formatDistance(profile.surfaceMeters, units)}, ` +
            `climb ${formatElevation(profile.climbMeters, units)}, ` +
            `descent ${formatElevation(profile.descentMeters, units)}`,
        );
      }
      return { title, lines, labels };
    }
    case "height": {
      if (points.length < 2 || !known(elevations)) {
        return {
          title: "Measure height difference",
          lines: points.length >= 2 ? ["Waiting for terrain…"] : [],
          labels: [],
        };
      }
      const [a, b] = [points[0]!, points[1]!];
      const stats = heightStats(a, b, elevations[0]!, elevations[1]!);
      return {
        title: `Height ${formatHeight(stats.verticalMeters, units)}`,
        lines: [
          `Horizontal ${formatDistance(stats.horizontalMeters, units)}`,
          `Slope distance ${formatDistance(stats.slopeMeters, units)}`,
          `Grade ${stats.gradePercent.toFixed(1)}% (${stats.slopeDegrees.toFixed(1)}°)`,
        ],
        labels: [
          {
            at: midpoint(a, b),
            text: formatHeight(stats.verticalMeters, units),
          },
          ...points.map((at, i) => ({
            at,
            text: formatElevation(elevations[i]!, units),
          })),
        ],
      };
    }
    case "angle": {
      if (points.length < 3) {
        return { title: "Measure angle", lines: [], labels: [] };
      }
      // Like point-cloud tools: the angle at every corner of the triangle, in 3D with terrain.
      const [a, b, c] = [points[0]!, points[1]!, points[2]!];
      const z = known(elevations) ? [elevations[0]!, elevations[1]!, elevations[2]!] : undefined;
      const at = (p: LngLat, vertex: LngLat, q: LngLat, i: [number, number, number]) =>
        angleDegrees(p, vertex, q, z ? [z[i[0]]!, z[i[1]]!, z[i[2]]!] : undefined);
      const angles = [at(c, a, b, [2, 0, 1]), at(a, b, c, [0, 1, 2]), at(b, c, a, [1, 2, 0])];
      const lines = [`At the other corners ${angles[0]!.toFixed(1)}°, ${angles[2]!.toFixed(1)}°`];
      if (z) {
        // Steepness of each leg from the middle point, e.g. foot → top of a cliff.
        const incline = (to: LngLat, zTo: number) => {
          const degrees = heightStats(b, to, z[1]!, zTo).slopeDegrees;
          return `${degrees > 0 ? "+" : ""}${degrees.toFixed(1)}`;
        };
        lines.push(
          `Leg inclines from the middle point ${incline(a, z[0]!)}°, ${incline(c, z[2]!)}° (+ uphill)`,
        );
        lines.push(`In the horizontal plane ${angleDegrees(a, b, c).toFixed(1)}°`);
      }
      return {
        title: `Angle ${angles[1]!.toFixed(1)}°`,
        lines,
        labels: points.map((p, i) => ({
          at: p,
          text: `${angles[i]!.toFixed(1)}°`,
        })),
      };
    }
    case "point":
      return {
        title: points.length === 0 ? "Pin points" : `${points.length} point(s)`,
        lines: [],
        labels: points.map((at, i) => {
          const coordinates = `${at[1].toFixed(6)}, ${at[0].toFixed(6)}`;
          const elevation = elevations[i];
          const slope = terrainSlope(at, elevationAt);
          return {
            at,
            text: [
              coordinates,
              elevation != undefined ? formatElevation(elevation, units) : undefined,
              slope ? formatSlope(slope) : undefined,
            ]
              .filter(Boolean)
              .join("\n"),
          };
        }),
      };
  }
}

/** How long the cursor rests before the readout adds the terrain slope. */
const SLOPE_REST_MS = 150;

export function CursorCoordinates({
  map,
  units,
}: {
  map: MapLibreMap;
  units: Units;
}): React.JSX.Element | null {
  const [cursor, setCursor] = useState<{
    lngLat: LngLat;
    elevation?: number;
    slope?: TerrainSlope;
  }>();
  const [copied, setCopied] = useState(false);
  const { classes } = useStyles();

  useEffect(() => {
    // One update per frame however fast the mouse moves; the slope (4 more terrain queries) only
    // once the cursor rests.
    let latest: LngLat | undefined;
    let frame: number | undefined;
    let restTimer: ReturnType<typeof setTimeout> | undefined;
    const elevationAt = (point: LngLat) => groundElevation(map, point);
    const onMove = (event: MapMouseEvent) => {
      latest = [event.lngLat.lng, event.lngLat.lat];
      frame ??= requestAnimationFrame(() => {
        frame = undefined;
        const lngLat = latest!;
        setCursor({ lngLat, elevation: elevationAt(lngLat) });
        clearTimeout(restTimer);
        restTimer = setTimeout(() => {
          const slope = terrainSlope(lngLat, elevationAt);
          setCursor((current) => (current?.lngLat === lngLat ? { ...current, slope } : current));
        }, SLOPE_REST_MS);
      });
    };
    // Keep the last position when the pointer leaves, so the readout can be clicked to copy.
    map.on("mousemove", onMove);
    return () => {
      map.off("mousemove", onMove);
      if (frame != undefined) {
        cancelAnimationFrame(frame);
      }
      clearTimeout(restTimer);
    };
  }, [map]);

  if (!cursor) {
    return null;
  }
  const text = formatCoordinates(cursor.lngLat);
  const elevation =
    cursor.elevation == undefined ? undefined : formatElevation(cursor.elevation, units);
  return (
    <Tooltip describeChild title={copied ? "Copied" : "Click to copy"}>
      <Paper
        component="button"
        type="button"
        className={classes.coordinates}
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => {
              setCopied(false);
            }, 1200);
          });
        }}
      >
        {text}
        {elevation != undefined && ` · ${elevation}`}
        {cursor.slope && ` · ${formatSlope(cursor.slope)}`}
      </Paper>
    </Tooltip>
  );
}

function formatCoordinates([lon, lat]: LngLat): string {
  return `${lat.toFixed(7)}, ${lon.toFixed(7)}`;
}

type Handle = { measurement: number; kind: "vertex" | "mid"; index: number };

type Measurement = {
  id: number;
  tool: MeasureTool;
  points: LngLat[];
  /** drawing: placing points; done: ended (double-click, Enter, or the tool's point count). */
  status: "drawing" | "done";
  /** Distance tool only: closed on its first point, so it measures an area. */
  closed: boolean;
};

let nextMeasurementId = 1;

/** Measurement tools and map gesture controls drawn over the map. */
export function MapToolbar(props: Props): React.JSX.Element {
  const { map, units, showCoordinates, setMeasureData, measuringRef, onFitToData, bottomLeft } =
    props;
  const { classes } = useStyles();
  const [tool, setTool] = useState<MeasureTool>();
  // Finished measurements stay on the map; the selected one is drawn into and edited.
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [selectedId, setSelectedId] = useState<number>();
  const [cursor, setCursor] = useState<{ lngLat: LngLat; onFirst: boolean }>();
  const [hasTerrain, setHasTerrain] = useState(map.getTerrain() != undefined);
  // Bumped when terrain tiles finish loading, so elevations get re-read.
  const [terrainTick, setTerrainTick] = useState(0);
  // Mirror for the map event handlers, which are bound once per tool.
  const stateRef = useLatest({ measurements, selectedId });

  useEffect(() => {
    measuringRef.current = tool != undefined;
  }, [tool, measuringRef]);

  useEffect(() => {
    const update = () => {
      setHasTerrain(map.getTerrain() != undefined);
    };
    map.on("terrain", update);
    map.on("styledata", update);
    return () => {
      map.off("terrain", update);
      map.off("styledata", update);
    };
  }, [map]);

  useEffect(() => {
    if (measurements.length === 0 || !hasTerrain) {
      return;
    }
    const onIdle = () => {
      setTerrainTick((n) => n + 1);
    };
    map.on("idle", onIdle);
    return () => {
      map.off("idle", onIdle);
    };
  }, [hasTerrain, map, measurements.length]);

  // Edits shared by the map gestures, the keys, and the result card's buttons
  const update = useCallback((id: number, change: (m: Measurement) => Measurement | undefined) => {
    setMeasurements((prev) =>
      prev.flatMap((m) => {
        if (m.id !== id) {
          return [m];
        }
        const next = change(m);
        return next && next.points.length > 0 ? [next] : [];
      }),
    );
  }, []);
  const finish = useCallback(
    (id: number) => {
      update(id, (m) => ({ ...m, status: "done" }));
      setCursor(undefined);
    },
    [update],
  );
  const removePoint = useCallback(
    (id: number, index: number) => {
      update(id, (m) => {
        const points = m.points.filter((_point, i) => i !== index);
        const { maxPoints } = TOOL_RULES[m.tool];
        return {
          ...m,
          points,
          closed: m.closed && points.length >= 3,
          status: maxPoints != undefined && points.length < maxPoints ? "drawing" : m.status,
        };
      });
    },
    [update],
  );
  // Earlier measurements stay on the map
  const startMeasurement = useCallback((newTool: MeasureTool, point: LngLat) => {
    const id = nextMeasurementId++;
    setMeasurements((prev) => [
      ...prev,
      { id, tool: newTool, points: [point], status: "drawing", closed: false },
    ]);
    setSelectedId(id);
  }, []);
  const deleteMeasurement = useCallback(
    (id: number) => {
      update(id, () => undefined);
      setSelectedId(undefined);
      setCursor(undefined);
    },
    [update],
  );

  useEffect(() => {
    if (!tool) {
      return;
    }
    const canvas = map.getCanvasContainer();
    canvas.style.cursor = "crosshair";
    map.doubleClickZoom.disable();

    const selected = () =>
      stateRef.current.measurements.find((m) => m.id === stateRef.current.selectedId);

    // Pick against the rendered handles, so hits match what is drawn (also on 3D terrain).
    const pickHandle = (
      event: MapMouseEvent | MapTouchEvent,
      radius = HANDLE_PICK_PX,
    ): Handle | undefined => {
      const layers = MEASURE_HANDLE_LAYERS.filter((id) => map.getLayer(id) != undefined);
      const { x, y } = event.point;
      const box: [PointLike, PointLike] = [
        [x - radius, y - radius],
        [x + radius, y + radius],
      ];
      const hits = map.queryRenderedFeatures(box, { layers });
      const hit = hits.find((f) => f.properties.kind === "vertex") ?? hits[0];
      return hit
        ? {
            measurement: Number(hit.properties.m),
            kind: hit.properties.kind as Handle["kind"],
            index: Number(hit.properties.i),
          }
        : undefined;
    };

    let drag: { id: number; index: number; moved: boolean } | undefined;
    let suppressClick = false;

    // Mouse and touch share one press/drag/release path; touch has no hover, so it only moves a drag
    const onPress = (event: MapMouseEvent | MapTouchEvent, handle: Handle | undefined) => {
      suppressClick = false; // a drag past clickTolerance fires no click, so a set flag is stale
      if (!handle) {
        return;
      }
      event.preventDefault(); // keep the map from panning (and pinching, for touch)
      setSelectedId(handle.measurement);
      if (handle.kind === "mid") {
        const point: LngLat = [event.lngLat.lng, event.lngLat.lat];
        update(handle.measurement, (m) => ({
          ...m,
          points: [
            ...m.points.slice(0, handle.index + 1),
            point,
            ...m.points.slice(handle.index + 1),
          ],
        }));
        drag = { id: handle.measurement, index: handle.index + 1, moved: true };
      } else {
        drag = { id: handle.measurement, index: handle.index, moved: false };
      }
      canvas.style.cursor = "grabbing";
    };
    const onMouseDown = (event: MapMouseEvent) => {
      onPress(event, event.originalEvent.button === 0 ? pickHandle(event) : undefined);
    };
    const onMouseMove = (event: MapMouseEvent | MapTouchEvent) => {
      const lngLat: LngLat = [event.lngLat.lng, event.lngLat.lat];
      if (drag) {
        const { id, index } = drag;
        drag.moved = true;
        update(id, (m) => ({
          ...m,
          points: m.points.map((p, i) => (i === index ? lngLat : p)),
        }));
        return;
      }
      const handle = pickHandle(event);
      canvas.style.cursor = handle ? "grab" : "crosshair";
      const current = selected();
      if (current?.status === "drawing") {
        const onFirst =
          TOOL_RULES[current.tool].editableShape &&
          handle?.measurement === current.id &&
          handle.kind === "vertex" &&
          handle.index === 0 &&
          current.points.length >= 3;
        setCursor({ lngLat, onFirst });
      }
    };
    const onTouchMove = (event: MapTouchEvent) => {
      if (drag) {
        onMouseMove(event);
      }
    };
    const onMouseUp = () => {
      if (drag) {
        suppressClick = drag.moved;
        drag = undefined;
        canvas.style.cursor = "grab";
      }
    };
    const onTouchStart = (event: MapTouchEvent) => {
      // A second finger is a pinch, never a handle drag, and a finger landing mid-drag ends it
      if (event.originalEvent.touches.length === 1) {
        onPress(event, pickHandle(event, TOUCH_PICK_PX));
      } else {
        onMouseUp();
      }
    };
    const onClick = (event: MapMouseEvent) => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      const handle = pickHandle(event);
      const current = selected();
      if (handle?.kind === "vertex") {
        if (event.originalEvent.altKey) {
          removePoint(handle.measurement, handle.index);
        } else if (handle.measurement !== current?.id) {
          setSelectedId(handle.measurement);
        } else if (
          TOOL_RULES[current.tool].editableShape &&
          current.status === "drawing" &&
          handle.index === 0 &&
          current.points.length >= 3
        ) {
          update(current.id, (m) => ({ ...m, closed: true }));
          finish(current.id);
        }
        // Clicking an existing point never adds a new one (this also absorbs double-clicks).
        return;
      }
      const point: LngLat = [event.lngLat.lng, event.lngLat.lat];
      if (current?.status === "drawing" && current.tool === tool) {
        // The second click of a double-click can land before the new point is rendered.
        const last = current.points[current.points.length - 1];
        if (last && map.project(last).dist(event.point) < HANDLE_PICK_PX) {
          return;
        }
        const { maxPoints } = TOOL_RULES[current.tool];
        update(current.id, (m) => ({
          ...m,
          points: [...m.points, point],
          status: maxPoints != undefined && m.points.length + 1 >= maxPoints ? "done" : m.status,
        }));
        return;
      }
      startMeasurement(tool, point);
    };
    const onDblClick = (event: MapMouseEvent) => {
      event.preventDefault();
      const current = selected();
      if (current?.status === "drawing" && current.points.length >= 2) {
        finish(current.id);
      }
    };
    const onContextMenu = (event: MapMouseEvent) => {
      const handle = pickHandle(event);
      if (handle?.kind === "vertex") {
        event.preventDefault();
        removePoint(handle.measurement, handle.index);
      }
    };
    // Only keys aimed at this panel (map canvas or toolbar), so other panels, dialogs, and menus
    // keep their keys.
    const panelRoot = map.getContainer().parentElement ?? map.getContainer();
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        !(target instanceof Node) ||
        !panelRoot.contains(target) ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      const current = selected();
      const drawing = current?.status === "drawing";
      const shortcut = findShortcut(
        MAP_SHORTCUTS.filter((s) => drawing || !DRAWING_ONLY_SHORTCUTS.has(s.id)),
        event,
      );
      switch (shortcut?.id) {
        case "map.cancel":
          if (current && drawing && TOOL_RULES[current.tool].lines && current.points.length >= 2) {
            finish(current.id);
          } else if (current) {
            setSelectedId(undefined);
            setCursor(undefined);
          } else {
            setTool(undefined);
          }
          break;
        case "map.finish":
          if (drawing) {
            finish(current.id);
          }
          break;
        case "map.deleteLastPoint":
          if (drawing) {
            removePoint(current.id, current.points.length - 1);
          }
          break;
        case "map.deleteMeasurement":
          if (!current) {
            return;
          }
          deleteMeasurement(current.id);
          break;
        default:
          return;
      }
      event.preventDefault();
      event.stopPropagation();
    };

    map.on("mousedown", onMouseDown);
    map.on("mousemove", onMouseMove);
    map.on("mouseup", onMouseUp);
    map.on("touchstart", onTouchStart);
    map.on("touchmove", onTouchMove);
    map.on("touchend", onMouseUp);
    map.on("touchcancel", onMouseUp);
    map.on("click", onClick);
    map.on("dblclick", onDblClick);
    map.on("contextmenu", onContextMenu);
    window.addEventListener("keydown", onKey, true);
    return () => {
      canvas.style.cursor = "";
      map.doubleClickZoom.enable();
      map.off("mousedown", onMouseDown);
      map.off("mousemove", onMouseMove);
      map.off("mouseup", onMouseUp);
      map.off("touchstart", onTouchStart);
      map.off("touchmove", onTouchMove);
      map.off("touchend", onMouseUp);
      map.off("touchcancel", onMouseUp);
      map.off("click", onClick);
      map.off("dblclick", onDblClick);
      map.off("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [deleteMeasurement, finish, map, removePoint, startMeasurement, stateRef, tool, update]);

  const { t } = useTranslation("panelContextMenu");
  const getContextMenuItems = useCallback(
    ({ clientX, clientY, target }: ContextPress): PanelContextMenuItem[] => {
      const canvas = map.getCanvasContainer();
      // A measuring tool uses presses and right-clicks itself
      if (tool != undefined || target == undefined || !canvas.contains(target)) {
        return [];
      }
      const rect = canvas.getBoundingClientRect();
      const { lng, lat } = map.unproject([clientX - rect.left, clientY - rect.top]).wrap();
      const point: LngLat = [lng, lat];
      const coordinates = formatCoordinates(point);
      const code = plusCode(point);
      const copy = (text: string) => () => {
        clipboard.copy(text).catch((err: unknown) => {
          console.error(err);
        });
      };
      return [
        {
          type: "item",
          label: t("copyCoordinates"),
          detail: coordinates,
          onclick: copy(coordinates),
        },
        { type: "item", label: t("copyPlusCode"), detail: code, onclick: copy(code) },
        {
          type: "item",
          label: t("copyGoogleMapsLink"),
          onclick: copy(
            `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordinates.replace(" ", ""))}`,
          ),
        },
        { type: "divider" },
        {
          type: "item",
          label: t("measureFromHere"),
          onclick: () => {
            setCursor(undefined);
            setTool("distance");
            startMeasurement("distance", point);
          },
        },
      ];
    },
    [map, startMeasurement, t, tool],
  );

  const selected = measurements.find((m) => m.id === selectedId);

  // While drawing, the cursor is a live point; on the first point it previews the closed area.
  const preview =
    tool != undefined &&
    selected?.status === "drawing" &&
    TOOL_RULES[selected.tool].lines &&
    cursor != undefined;
  const live = preview && !cursor.onFirst ? cursor.lngLat : undefined;
  const isClosed = (m: Measurement) =>
    m.closed || (m.id === selected?.id && preview && cursor.onFirst);
  const pointsOf = useCallback(
    (m: Measurement) => (m.id === selected?.id && live ? [...m.points, live] : m.points),
    [live, selected?.id],
  );

  // Summaries sample terrain heavily (profiles, slopes), so only the measurement being drawn is
  // recomputed as the cursor moves; the others are cached per (immutable) measurement object.
  const summaryCache = useRef(new WeakMap<Measurement, { key: string; summary: Summary }>());
  const summaries = useMemo(() => {
    const elevationAt = (point: LngLat) => groundElevation(map, point);
    const cacheKey = `${units}|${hasTerrain}|${terrainTick}`;
    return new Map(
      measurements.map((m) => {
        if (m.id === selected?.id && preview) {
          return [
            m.id,
            summarize(m.tool, pointsOf(m), isClosed(m) ? "area" : "path", units, elevationAt),
          ];
        }
        const cached = summaryCache.current.get(m);
        if (cached?.key === cacheKey) {
          return [m.id, cached.summary];
        }
        const summary = summarize(m.tool, m.points, m.closed ? "area" : "path", units, elevationAt);
        summaryCache.current.set(m, { key: cacheKey, summary });
        return [m.id, summary];
      }),
    );
    // isClosed depends on the same inputs as pointsOf.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    map,
    measurements,
    pointsOf,
    preview,
    selected?.id,
    hasTerrain,
    terrainTick,
    units,
    cursor?.onFirst,
  ]);

  useEffect(() => {
    setMeasureData({
      type: "FeatureCollection",
      features: measurements.flatMap(
        (m) =>
          measureFeatures(
            m.id,
            m.points,
            TOOL_RULES[m.tool],
            isClosed(m) ? "area" : "path",
            m.id === selected?.id ? live : undefined,
          ).features,
      ),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor?.onFirst, live, measurements, selected?.id, setMeasureData]);

  // Labels anchored on the map (they follow 3D terrain). Markers are reused and only updated
  // when their position or text changes, instead of being recreated on every pointer move.
  const markersRef = useRef(new Map<string, Marker>());
  useEffect(() => {
    const markers = markersRef.current;
    const seen = new Set<string>();
    for (const [id, summary] of summaries) {
      summary.labels.forEach((label, i) => {
        const key = `${id}:${i}`;
        seen.add(key);
        const existing = markers.get(key);
        if (existing) {
          const at = existing.getLngLat();
          if (at.lng !== label.at[0] || at.lat !== label.at[1]) {
            existing.setLngLat(label.at);
          }
          if (existing.getElement().textContent !== label.text) {
            existing.getElement().textContent = label.text;
          }
        } else {
          markers.set(
            key,
            new Marker({
              element: labelElement(label.text),
              anchor: "bottom",
              offset: [0, -8],
            })
              .setLngLat(label.at)
              .addTo(map),
          );
        }
      });
    }
    for (const [key, marker] of markers) {
      if (!seen.has(key)) {
        marker.remove();
        markers.delete(key);
      }
    }
  }, [map, summaries]);
  useEffect(
    () => () => {
      for (const marker of markersRef.current.values()) {
        marker.remove();
      }
      markersRef.current.clear();
    },
    [map],
  );

  const summary = selected ? summaries.get(selected.id) : undefined;
  const activeRules = tool ? TOOL_RULES[tool] : undefined;
  const hint =
    tool === "point"
      ? "Click to pin points."
      : selected?.status === "drawing"
        ? tool === "distance"
          ? "Click the first point for an area, double-click to end."
          : activeRules?.maxPoints === 3
            ? "Click three points; the angle is at the middle one."
            : "Click the bottom, then the top."
        : "Click the map to start.";
  // Stored as `1`, the value earlier versions wrote
  const [hintSeenValue, setHintSeenValue] = useLocalStorage(HINT_SEEN_KEY, 0);
  const hintSeen = hintSeenValue === 1;
  useEffect(() => {
    if (!hintSeen && !tool && measurements.length > 0) {
      setHintSeenValue(1);
    }
  }, [hintSeen, measurements.length, setHintSeenValue, tool]);

  // Hosted in MapLibre's top-right stack, so it sits right below zoom and compass.
  const [controlElement, setControlElement] = useState<HTMLElement>();
  useEffect(() => {
    const element = document.createElement("div");
    element.className = "maplibregl-ctrl";
    const control: IControl = {
      onAdd: () => element,
      onRemove: () => {
        element.remove();
      },
    };
    map.addControl(control, "top-right");
    setControlElement(element);
    return () => {
      if (map.hasControl(control)) {
        map.removeControl(control);
      }
    };
  }, [map]);
  const foldTools = useIsShorterThan(map.getContainer(), FOLD_TOOLS_BELOW_PX);
  const activeTool = TOOLS.find((option) => option.tool === tool);
  const activeToolTitle = usePanelButtonTitle(activeTool?.button ?? MAP_BUTTONS.measuringTools);
  const measuringToolsTitle = usePanelButtonTitle(MAP_BUTTONS.measuringTools);
  const ActiveToolIcon = (activeTool?.button ?? MAP_BUTTONS.measuringTools).icon;

  return (
    <>
      <PanelContextMenu getItems={getContextMenuItems} />
      {controlElement &&
        createPortal(
          <OverlayToolbar>
            <OverlayButton
              button={MAP_BUTTONS.zoomToData}
              disabled={!onFitToData}
              onClick={() => {
                onFitToData?.();
              }}
            />
            <Divider />
            <OverlayToolGroup
              collapsed={foldTools}
              label={measuringToolsTitle}
              icon={<ActiveToolIcon fontSize="small" />}
              active={tool != undefined}
            >
              {TOOLS.map(({ tool: option, button, needsTerrain = false }) => {
                const disabled = needsTerrain && !hasTerrain;
                return (
                  <OverlayButton
                    key={option}
                    button={button}
                    tooltip={
                      disabled
                        ? (title) => `${title} (turn on 3D terrain in an elevation layer)`
                        : undefined
                    }
                    disabled={disabled}
                    pressed={tool === option}
                    onClick={() => {
                      setSelectedId(undefined);
                      setCursor(undefined);
                      setTool((prev) => (prev === option ? undefined : option));
                    }}
                  />
                );
              })}
              {/* Always rendered so activating a tool doesn't shift the toolbar. */}
              <OverlayButton
                button={MAP_BUTTONS.clearAll}
                disabled={measurements.length === 0}
                onClick={() => {
                  setMeasurements([]);
                  setSelectedId(undefined);
                }}
              />
            </OverlayToolGroup>
          </OverlayToolbar>,
          controlElement,
        )}
      <div className={classes.topLeft}>
        {tool && (
          <Paper className={classes.result}>
            <Typography variant="body2" style={{ fontWeight: fontWeight.strong }}>
              {summary?.title ?? activeToolTitle}
            </Typography>
            {summary?.lines.map((line) => (
              <Typography
                key={line}
                variant="caption"
                color="textSecondary"
                style={{ display: "block" }}
              >
                {line}
              </Typography>
            ))}
            {!hintSeen && (
              <Typography variant="caption" color="textSecondary" style={{ display: "block" }}>
                {hint} Drag to move, right-click to delete.
              </Typography>
            )}
            {selected && (
              // The keys' and double-click's actions, for touch and for discovery
              <div className={classes.resultActions}>
                {selected.status === "drawing" && (
                  <>
                    <PanelIconButton
                      button={MAP_BUTTONS.finishMeasurement}
                      disabled={selected.points.length < 2}
                      onClick={() => {
                        finish(selected.id);
                      }}
                    />
                    <PanelIconButton
                      button={MAP_BUTTONS.undoPoint}
                      onClick={() => {
                        removePoint(selected.id, selected.points.length - 1);
                      }}
                    />
                  </>
                )}
                <PanelIconButton
                  button={MAP_BUTTONS.deleteMeasurement}
                  onClick={() => {
                    deleteMeasurement(selected.id);
                  }}
                />
              </div>
            )}
          </Paper>
        )}
      </div>
      {(showCoordinates || bottomLeft != undefined) && (
        <div className={classes.bottomLeft}>
          {bottomLeft}
          {showCoordinates && <CursorCoordinates map={map} units={units} />}
        </div>
      )}
    </>
  );
}
