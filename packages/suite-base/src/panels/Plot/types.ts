// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Chart, ChartDataset } from "chart.js";
import type { AnnotationOptions } from "chartjs-plugin-annotation";
import { TFunction } from "i18next";
import { RefObject } from "react";

import { Immutable, SettingsTreeActionUpdatePayload } from "@digitalis/suite";
import type { StateLabel } from "@digitalis/suite-base/components/Chart/types";
import type {
  PanInput,
  WheelInput,
} from "@digitalis/suite-base/components/Chart/worker/ChartViewport";
import { PanelContextMenuItem } from "@digitalis/suite-base/components/PanelContextMenu";
import { TimeBasedChartTooltipData } from "@digitalis/suite-base/components/TimeBasedChart/TimeBasedChartTooltipContent";
import { OffscreenCanvasRenderer } from "@digitalis/suite-base/panels/Plot/OffscreenCanvasRenderer";
import type { PlotCoordinator } from "@digitalis/suite-base/panels/Plot/PlotCoordinator";
import { CurrentCustomDatasetsBuilder } from "@digitalis/suite-base/panels/Plot/builders/CurrentCustomDatasetsBuilder";
import { CustomDatasetsBuilder } from "@digitalis/suite-base/panels/Plot/builders/CustomDatasetsBuilder";
import { IndexDatasetsBuilder } from "@digitalis/suite-base/panels/Plot/builders/IndexDatasetsBuilder";
import { TimestampDatasetsBuilder } from "@digitalis/suite-base/panels/Plot/builders/TimestampDatasetsBuilder";
import {
  PlotConfig,
  PlotPath,
  PlotXAxisVal,
  PlotYAxis,
} from "@digitalis/suite-base/panels/Plot/utils/config";
import { DeltaMarker } from "@digitalis/suite-base/panels/shared/types";
import { Bounds, Bounds1D } from "@digitalis/suite-base/types/Bounds";
import { SaveConfig } from "@digitalis/suite-base/types/panels";
import type { ContextPress } from "@digitalis/suite-base/util/listenForContextPress";

import { OriginalValue } from "./utils/datum";
import type { SeriesTransform } from "./utils/seriesTransform";

export type Scale = {
  min: number;
  max: number;
  left: number;
  right: number;
};

export type YScale = {
  min: number;
  max: number;
  /** Logarithmic scale */
  log?: boolean;
  top: number;
  bottom: number;
};

/** Axis scales of the drawn chart; an axis the chart lacks is unset */
export type ChartScales = { x?: Scale; y?: YScale; y2?: YScale };

export type ZoomMode = NonNullable<WheelInput["zoomMode"]>;

export type InteractionEvent =
  | (WheelInput & { type: "wheel" })
  | (PanInput & { type: "panstart" | "panmove" | "scroll" })
  | { type: "panend" };

export type Datum = { x: number; y: number } & { value?: OriginalValue } & StateLabel;

/** Part of the x range colored by a shading series */
export type ShadeSpan = { start: number; end: number; color: string; label?: string };

export type Dataset = ChartDataset<"scatter", Datum[]> & {
  /** Drawn behind the lines, see `createShadingPlugin` */
  shadeSpans?: ShadeSpan[];
  /** The points' y are values; the chart draws them moved by this */
  transform?: SeriesTransform;
};

export type ChartType = Chart<"scatter", Datum[]>;

export type HoverElement = {
  data: Datum;
  configIndex: number;
  /** Seconds between the sample and the hovered time, set when the sample is not under the cursor. */
  ageSec?: number;
};

/** Canvas-pixel rectangle */
export type PixelRect = { left: number; right: number; top: number; bottom: number };

export type ReferenceLine = {
  color: string;
  value: number;
  /** "x" draws a vertical line */
  scaleID?: "x" | "y" | "y2";
  label?: string;
  /** Dash pattern in pixels (on, off, …); unset is solid */
  lineDash?: readonly number[];
  width?: number;
  /** Fill between series on the line's axis and the line where they are above or below it */
  shade?: "above" | "below";
  /** Config indices of the series to shade; unset shades all */
  shadeSeries?: number[];
};

export type SecondaryYAxisOptions = {
  display: boolean;
  showLabels: boolean;
  label: string;
  showGrid: boolean;
};

/** `isMoved`: the gestures of the update moved the view */
export type UpdatedBounds = Bounds & { isMoved?: boolean };

export type UpdateAction = {
  type: "update";
  size?: { width: number; height: number };
  showXAxisLabels?: boolean;
  showYAxisLabels?: boolean;
  xAxisLabel?: string;
  yAxisLabel?: string;
  xBounds?: Partial<Bounds1D>;
  /** xBounds follow playback: move them in whole device pixels so dense lines don't shimmer */
  snapXBounds?: boolean;
  yBounds?: Partial<Bounds1D>;
  y2Bounds?: Partial<Bounds1D>;
  y2Axis?: SecondaryYAxisOptions;
  /** Logarithmic y axes */
  yLogScale?: boolean;
  y2LogScale?: boolean;
  showXAxisGrid?: boolean;
  showYAxisGrid?: boolean;
  /**
   * Format x ticks as wall-clock time (absoluteStartSec: seconds of the plot's x = 0) or as seconds
   * before the current time (relativeToNow, with xNowSec). Neither shows seconds since start.
   */
  xTickFormat?: { absoluteStartSec?: number; relativeToNow?: boolean };
  /** Current time on the x-axis, for relativeToNow ticks. Sent apart so it can change every frame. */
  xNowSec?: number;
  /** Lock one x unit to one y unit */
  equalAxes?: boolean;
  zoomMode?: ZoomMode;
  referenceLines?: ReferenceLine[];
  /** Replaces the reference lines */
  annotations?: AnnotationOptions[];
  interactionEvents?: InteractionEvent[];
  /** Auto-scaled y axes never shrink: they keep the widest data range seen since the last reset */
  holdYRange?: boolean;
  /** Forget the held y ranges, e.g. after a seek or a view reset */
  resetHeldYRange?: boolean;
  /**
   * New datasets for these bounds follow: lay the chart out now, to report its bounds, but draw it
   * once with them instead of first with the old ones
   */
  datasetsFollow?: boolean;
};

export type PlotProps = {
  config: PlotConfig;
  saveConfig: SaveConfig<PlotConfig>;
};

export type ElementAtPixelArgs = {
  clientX: number;
  clientY: number;
  canvasX: number;
  canvasY: number;
};

export type UseHoverHandlersHook = {
  onMouseMove: (event: React.MouseEvent<HTMLElement>) => void;
  onMouseOut: () => void;
  onWheel: (event: React.WheelEvent<HTMLElement>) => void;
  onResetView: () => void;
  onFitToData: () => void;
  onClick: (event: React.MouseEvent<HTMLElement>) => void;
  onClickPath: (index: number) => void;
  focusedPath: string[] | undefined;
  /** Runners for {@link PLOT_SHORTCUTS}, by shortcut id. */
  keyDownHandlers: {
    "plot.zoomY": () => void;
    "plot.zoomXY": () => void;
    "plot.resetView": () => boolean;
    "plot.fitToData": () => boolean;
  };
  /** By key: releasing a held zoom-mode key of {@link PLOT_SHORTCUTS} restores the default. */
  keyUpHandlers: Record<string, () => void>;
  getPanelContextMenuItems: (press?: ContextPress) => PanelContextMenuItem[];
  /** True while the mouse is over the plot */
  isHovered: () => boolean;
};

export type TooltipStateSetter = {
  x: number;
  y: number;
  data: TimeBasedChartTooltipData[];
  /** Line above the values, e.g. how long ago the hovered time was on a live source */
  header?: string;
};

export type ChartRendererProps = {
  canvas: OffscreenCanvas;
  devicePixelRatio: number;
  gridColor: string;
  tickColor: string;
  titleColor: string;
  /** "states" draws colored bands with labels, see `applyStateStyle` */
  style?: "states";
};

export type ChartOptionsPlot = Omit<ChartRendererProps, "canvas" | "style">;

export type VerticalBarsProps = {
  coordinator?: PlotCoordinator;
  hoverComponentId: string;
  xAxisIsPlaybackTime: boolean;
};

export type DeltaMarkerBarsProps = {
  coordinator?: Pick<PlotCoordinator, "on" | "off">;
  /** Whether Measure mode is active - the DeltaOverlay renders as soon as this is true. */
  active: boolean;
  markerA?: DeltaMarker;
  markerB?: DeltaMarker;
  colorsByDatasetIndex: Record<string, string>;
  /** Of each series, by config index: its marker sits on the drawn line */
  transformsByConfigIndex?: readonly (SeriesTransform | undefined)[];
  deltaRowLabel: string;
  xColumnLabel: string;
  yColumnLabel: string;
  markerALabel: string;
  markerBLabel: string;
  onRemoveMarkerA: () => void;
  onRemoveMarkerB: () => void;
  /** Shown below the delta overlay, e.g. range statistics */
  children?: React.ReactNode;
};

export type UsePlotDataHandling = {
  colorsByDatasetIndex: Record<string, string>;
  labelsByDatasetIndex: Record<string, string>;
  datasetsBuilder:
    | TimestampDatasetsBuilder
    | IndexDatasetsBuilder
    | CustomDatasetsBuilder
    | CurrentCustomDatasetsBuilder;
};

export type UsePlotInteractionHandlersProps = {
  canvasDiv: HTMLDivElement | null;
  config: PlotConfig;
  coordinator: PlotCoordinator | undefined;
  draggingRef: RefObject<boolean>;
  renderer: OffscreenCanvasRenderer | undefined;
  setActiveTooltip: (data: TooltipStateSetter | undefined) => void;
  shouldSync: boolean;
  subscriberId: string;
};

/** Canvas-pixel position of a series at the current time */
export type PlayheadPoint = { configIndex: number; color: string; left: number; top: number };

export type PlotCoordinatorEventTypes = {
  timeseriesBounds(bounds: Immutable<Bounds1D>): void;

  /** X scale changed. */
  xScaleChanged(scale: Scale | undefined): void;

  /** Y scale changed. */
  yScaleChanged(scale: YScale | undefined): void;

  /** Where the series are at the current time, on plots over a path. Series out of view are left out. */
  playheadPointsChanged(points: readonly PlayheadPoint[]): void;

  /** Current values changed (for displaying in the legend) */
  currentValuesChanged(values: readonly unknown[]): void;

  /** Series with derived values recomputed from thinned live samples. */
  approximateSeriesChanged(indices: readonly number[]): void;

  /** Paths with mismatched data lengths were detected */
  pathsWithMismatchedDataLengthsChanged(pathsWithMismatchedDataLengths: string[]): void;

  /** Rendering updated the viewport. `canReset` is true if the viewport can be reset. */
  viewportChange(canReset: boolean): void;
};

export type ConfigBounds = { x: Partial<Bounds1D>; y: Partial<Bounds1D> };

export type HandleUpdateAction = { draft: PlotConfig } & Omit<
  SettingsTreeActionUpdatePayload,
  "input"
>;

export type MakeSeriesNode = {
  path: PlotPath;
  /** Cross-message modifiers like `.@derivative` need a time axis */
  supportsStreamModifiers: boolean;
  index: number;
  axis: PlotYAxis;
  canDelete: boolean;
  canReorder: boolean;
  t: TFunction<"plot">;
  /** Some series settings only apply to one x-axis mode */
  xAxisVal?: PlotXAxisVal;
  /** Series a horizontal reference line can shade; unset when shading doesn't apply */
  shadeSeriesOptions?: { label: string; value: string }[];
};

export type MakeRootSeriesNode = {
  paths: PlotPath[];
  secondaryAxes: PlotConfig["secondaryAxes"];
  supportsStreamModifiers: boolean;
  t: TFunction<"plot">;
  xAxisVal?: PlotXAxisVal;
  /** Reference lines can shade series (time display only) */
  canShade?: boolean;
};

/** A series shown in the legend of an exported image */
export type ImageLegendEntry = { label: string; color: string };
