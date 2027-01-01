// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Opaque } from "ts-essentials";

import { MessagePath } from "@digitalis/message-path";
import type { Immutable, Time, MessageEvent } from "@digitalis/suite";
import type { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";
import type { Bounds1D } from "@digitalis/suite-base/components/TimeBasedChart/types";
import type { PlayerState } from "@digitalis/suite-base/players/types";

import type { Dataset } from "../types";
import type { PlotDrawAs, PlotTimestampMethod, RollingFunction } from "../utils/config";
import { OriginalValue } from "../utils/datum";
import type { PackedDataset } from "../utils/packedDataset";
import { RangeStat } from "../utils/rangeStats";
import type { SeriesTransform } from "../utils/seriesTransform";

type CsvDatum = {
  x: number;
  y: number;
  receiveTime: Time;
  headerStamp?: Time;
  value: OriginalValue;
};

/** A position in plot values */
export type PlotPoint = { x: number; y: number };

type Size = { width: number; height: number };

/**
 * Identifier used to determine whether previous data can be reused when the config changes.
 * Compare with deep equality.
 */
export type SeriesConfigKey = Opaque<string, "series-config-key">;

export type SeriesItem = {
  key: SeriesConfigKey;
  /** The original index of this series in config.paths */
  configIndex: number;
  messagePath: string;
  parsed: MessagePath;
  color: string;
  /** Used for points when lines are also shown to provide extra contrast */
  contrastColor: string;
  timestampMethod: PlotTimestampMethod;
  /** The time field for the "customField" timestamp method. On the same topic as `parsed`. */
  timestampParsed?: MessagePath;
  showLine: boolean;
  lineSize: number;
  /** Dash pattern of the line in pixels; unset or empty is solid */
  lineDash?: readonly number[];
  enabled: boolean;
  interpolation?: "linear" | "step";
  /** Break the line where the topic stopped sending for long (timestamp plots) */
  breakAtDropouts?: boolean;
  /** chart.js scale id: "y" (primary) or "y2" (secondary) */
  yAxisID?: "y" | "y2";
  /** Scales and shifts the drawn line */
  transform?: SeriesTransform;
  /** Rolling window in samples (timestamp plots); 0 disables it. */
  smoothing?: number;
  /** What that window computes; the average if unset */
  rollingFunction?: RollingFunction;
  /** Color the background instead of drawing a line (timestamp plots) */
  drawAs?: PlotDrawAs;
  /** Own x-value path (path x-axis plots). Must be on the same topic as `parsed`. */
  xParsed?: MessagePath;
};

export type Viewport = {
  /**
   * The data bounds of the viewport. The bounds hint which data will be visible to the user. When
   * undefined, assumes that all data is visible in the viewport.
   */
  bounds: {
    x?: Partial<Bounds1D>;
    y?: Partial<Bounds1D>;
  };
  /** The pixel size of the viewport */
  size: Size;
  /**
   * Plot each series' spectrum or histogram instead of the series itself (time plots only). The
   * x/y bounds above then are frequency/value and magnitude/count bounds.
   */
  analysis?: PlotAnalysis;
};

export type PlotAnalysis = {
  mode: "fft" | "histogram";
  /** Samples whose x (time) is in this range; all samples when undefined */
  timeRange?: Partial<Bounds1D>;
  /** Histogram bin count; automatic when undefined */
  bins?: number;
};

export type CsvDataset = {
  label: string;
  /** Index of the series in config.paths */
  configIndex: number;
  data: CsvDatum[];
};

export type MessageRangeOptions = {
  /** First batch of a new range read: replaces what earlier reads loaded */
  isReset: boolean;
  /** Only these series read this batch (a read started for newly added series) */
  seriesKeys?: ReadonlySet<SeriesConfigKey>;
  /** Whether this read also feeds the panel's x-axis path; defaults to true */
  readsXAxis?: boolean;
  /** Collect the batch here instead of applying it: it belongs to an earlier window */
  earlier?: EarlierRange;
};

/**
 * A window of history earlier than what a playhead-first read loaded. handleMessageRange collects
 * the window's batches here and prependMessageRange puts them in front together: inserting each
 * batch in front on its own moved every loaded row per batch.
 */
export type EarlierRange = { actions: object[] };

export type GetViewportDatasetsResult<T extends Dataset | PackedDataset = Dataset> = {
  /**
   * Indices correspond to original indices of series in `config.paths`. Array may be sparse if
   * series are invalid (parsing fails) or if they are disabled.
   */
  datasetsByConfigIndex: readonly (T | undefined)[];
  pathsWithMismatchedDataLengths: ReadonlySet<string>;
  /** Config indices of enabled series whose values were recomputed from thinned live history. */
  approximateSeries?: readonly number[];
};

export type HandlePlayerStateResult = {
  /**
   * The x-axis range of the dataset if it is known.
   *
   * Setting the range to undefined indicates the builder does not know the range or does not want
   * to impose a specific range.
   */
  range?: Immutable<Bounds1D>;
  /** True if the datasets were changed (i.e. the builder extracted new data from the state) */
  datasetsChanged: boolean;
};

/**
 * IDatasetBuilder defines methods for updating the building a dataset.
 *
 * Dataset updates (via new player state, and config) are synchronous and the callers do not expect
 * to wait on any promise. While getting the viewport datasets and csv data are async to allow them
 * to happen on a worker.
 */
interface IDatasetsBuilder {
  handlePlayerState(state: Immutable<PlayerState>): HandlePlayerStateResult | undefined;

  /**
   * The builder can provide an implementation of this method to incrementally accumulate full
   * message history delivered via `subscribeMessageRange`. Each call provides a batch of messages
   * for a single topic, together with a `startTime` used to compute relative x-axis offsets.
   *
   * When `options.isReset` is true the builder should discard any previously accumulated data for
   * that topic before processing the new batch, signalling the start of a fresh range subscription
   * (e.g. after a seek). Subsequent calls with `isReset: false` append to the existing data.
   */
  handleMessageRange?(
    messages: Immutable<MessageEvent[]>,
    options: MessageRangeOptions,
    startTime?: Immutable<Time>,
  ): void;

  /** Puts a window collected through `options.earlier` in front of the data loaded so far */
  prependMessageRange?(earlier: EarlierRange): void;

  setSeries(series: Immutable<SeriesItem[]>): void;

  /**
   * Optional: return the x-axis path if this builder reads a separate x-axis path (e.g. custom
   * x-axis mode). The coordinator subscribes to its topic in addition to the y-series topics so
   * that handleMessageRange receives batches for it, and restarts that read when the path changes.
   * The returned object must keep its identity while the path is unchanged.
   */
  getXPath?(): Immutable<MessagePath> | undefined;

  /**
   * Optional: fields of other topics that the series' modifiers read (`.@sub(/other.data)`). The
   * coordinator reads those topics too, feeds their range reads in here, and holds back the series
   * that use them until they are read. Without a range source the builder feeds it from frames.
   */
  readonly topicArgs?: TopicArgIndex;

  getViewportDatasets(
    viewport: Immutable<Viewport>,
  ): Promise<GetViewportDatasetsResult<Dataset | PackedDataset>>;

  /** Frees its worker, if it has one; the builder isn't used afterwards */
  destroy?(): void;

  /**
   * Optional: the plotted value at `x` of each series whose y is computed across samples (stream
   * modifiers, moving average), by config index. The legend shows it instead of the raw value.
   */
  getDerivedValuesAt?(x: number): Promise<readonly unknown[]>;

  /** Optional: the point each series is at when `time` is reached, by config index (sparse). */
  getPointsAt?(time: Immutable<Time>): Promise<readonly (PlotPoint | undefined)[]>;

  /** Optional: the x span of the data of the enabled series; undefined without data */
  getDataXRange?(): Promise<Bounds1D | undefined>;

  /** All data, or only the samples whose x is within `xRange` (filtered where the data lives). */
  getCsvData(xRange?: Immutable<Bounds1D>): Promise<CsvDataset[]>;

  /** Statistics of the enabled series over the samples whose x is within `xRange`. */
  getRangeStats(xRange: Immutable<Bounds1D>): Promise<RangeStat[]>;
}

export type { IDatasetsBuilder };
