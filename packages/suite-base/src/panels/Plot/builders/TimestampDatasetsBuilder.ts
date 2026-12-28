// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as Comlink from "@foxglove/comlink";
import { compare, toSec, subtract as subtractTime } from "@foxglove/rostime";

import { pushAll } from "@digitalis/den/collection";
import { ComlinkWrap } from "@digitalis/den/worker";
import { Immutable, MessageEvent, Time } from "@digitalis/suite";
import { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";
import { simpleGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/simpleGetMessagePathDataItems";
import type { Bounds1D } from "@digitalis/suite-base/components/TimeBasedChart/types";
import { LiveReplayFilter } from "@digitalis/suite-base/players/liveHistory/LiveReplayFilter";
import { PlayerState } from "@digitalis/suite-base/players/types";
import { getTimestampForMessage } from "@digitalis/suite-base/util/time";

import {
  CsvDataset,
  EarlierRange,
  GetViewportDatasetsResult,
  HandlePlayerStateResult,
  IDatasetsBuilder,
  MessageRangeOptions,
  SeriesItem,
  Viewport,
} from "./IDatasetsBuilder";
import type {
  DataItem,
  TimestampDatasetsBuilderImpl,
  UpdateDataAction,
} from "./TimestampDatasetsBuilderImpl";
import { buildCurrentSeriesActions, buildFullSeriesActions, mergeAppends } from "./utils";
import type { Dataset } from "../types";
import { resolveChartDatum } from "../utils/datum";
import type { PackedDataset } from "../utils/packedDataset";
import { RangeStat } from "../utils/rangeStats";
import { getSeriesTimestamp } from "../utils/seriesTimestamp";

// If the datasets builder is garbage collected we also need to cleanup the worker
// This registry ensures the worker is cleaned up when the builder is garbage collected
const registry = new FinalizationRegistry<() => void>((dispose) => {
  dispose();
});

type TimestampSeriesItem = {
  config: Immutable<SeriesItem>;
};

/**
 * TimestampDatasetsBuilder builds timeseries datasets.
 *
 * It supports full (preload) data and current frame data. The series datums are extracted from
 * input player states and sent to the worker. The worker accumulates the data and provides
 * downsampled data.
 */
export class TimestampDatasetsBuilder implements IDatasetsBuilder {
  #datasetsBuilderRemote: Comlink.Remote<Comlink.RemoteObject<TimestampDatasetsBuilderImpl>>;

  #pendingDispatch: Immutable<UpdateDataAction>[] = [];

  #lastSeekTime = 0;
  /** The messages of the last state handled, so a repeated state adds nothing */
  #lastMessages?: NonNullable<Immutable<PlayerState>["activeData"]>["messages"];

  #startTime: Immutable<Time> | undefined;

  /** Live sources only */
  #replayFilter = new LiveReplayFilter();

  #series: Immutable<TimestampSeriesItem[]> = [];
  // True once handleMessageRange has been called — indicates a range-capable source (file/bag).
  // When true, handlePlayerState skips append-current since the full history comes from the range.
  #hasRangeSource = false;
  readonly #dispose: () => void;
  #destroyed = false;

  public readonly topicArgs = new TopicArgIndex();

  public constructor() {
    const worker = new Worker(new URL("./TimestampDatasetsBuilderImpl.worker", import.meta.url));
    const { remote, dispose } =
      ComlinkWrap<Comlink.RemoteObject<TimestampDatasetsBuilderImpl>>(worker);
    this.#datasetsBuilderRemote = remote;
    this.#dispose = dispose;
    registry.register(this, dispose, this);
  }

  /** Ends the worker now; the registry only does it once garbage collection gets to it */
  public destroy(): void {
    this.#destroyed = true;
    registry.unregister(this);
    this.#dispose();
  }

  /**
   * Calls the worker, unless the builder is destroyed: then the call never settles, like the calls
   * the terminated worker drops. A caller parked on an await when the panel unmounts would
   * otherwise hit the released proxy and reject.
   */
  async #call<R>(
    fn: (remote: Comlink.Remote<Comlink.RemoteObject<TimestampDatasetsBuilderImpl>>) => Promise<R>,
  ): Promise<R> {
    return await (this.#destroyed ? new Promise<R>(() => {}) : fn(this.#datasetsBuilderRemote));
  }

  public handlePlayerState(state: Immutable<PlayerState>): HandlePlayerStateResult | undefined {
    const activeData = state.activeData;
    if (!activeData) {
      return;
    }

    const didSeek = activeData.lastSeekTime !== this.#lastSeekTime;
    this.#lastSeekTime = activeData.lastSeekTime;

    // Live sources slide their start time along with the history window. x is relative to it, so
    // move what is already stored or old and new points disagree and the line jumps.
    if (this.#startTime && compare(this.#startTime, activeData.startTime) !== 0) {
      this.#pendingDispatch.push({
        type: "shift-x",
        delta: toSec(subtractTime(activeData.startTime, this.#startTime)),
      });
    }
    this.#startTime = activeData.startTime;

    // The same state can be handled again (a config change, another panel's subscription change):
    // its messages are appended already
    let msgEvents = activeData.messages === this.#lastMessages ? [] : activeData.messages;
    this.#lastMessages = activeData.messages;
    let datasetsChanged = false;
    if (!this.#hasRangeSource) {
      if (didSeek && !this.#replayFilter.seek(activeData.endTime)) {
        for (const { config } of this.#series) {
          this.#pendingDispatch.push({ type: "reset-current", series: config.key });
        }
      }
      msgEvents = this.#replayFilter.takeNew(msgEvents);
    }
    if (!this.#hasRangeSource) {
      // Without a range the frames are the only source of other topics' values
      this.topicArgs.add(msgEvents);
      this.topicArgs.trimBefore(activeData.startTime);
    }
    if (!this.#hasRangeSource && msgEvents.length > 0) {
      const { actions: seriesActions, datasetsChanged: seriesChanged } = buildCurrentSeriesActions(
        this.#series,
        (config) => readMessagePathItems(msgEvents, config, activeData.startTime, this.topicArgs),
      );
      pushAll(this.#pendingDispatch, seriesActions);
      datasetsChanged ||= seriesChanged;
    }

    return {
      range: { min: 0, max: toSec(subtractTime(activeData.endTime, activeData.startTime)) },
      datasetsChanged,
    };
  }

  public handleMessageRange(
    messages: Immutable<MessageEvent[]>,
    options: MessageRangeOptions,
    startTime: Immutable<Time>,
  ): void {
    this.#hasRangeSource = true;
    const topic = messages[0]?.topic;
    if (!topic) {
      return;
    }
    const actions = buildFullSeriesActions(this.#series, topic, options, (config) =>
      readMessagePathItems(messages, config, startTime, this.topicArgs),
    );
    pushAll(options.earlier?.actions ?? this.#pendingDispatch, actions);
  }

  public prependMessageRange(earlier: EarlierRange): void {
    pushAll(this.#pendingDispatch, mergeAppends(earlier.actions as Immutable<UpdateDataAction>[]));
  }

  public setSeries(series: Immutable<SeriesItem[]>): void {
    this.#series = series.map((item) => ({ config: item }));
    this.#pendingDispatch.push({
      type: "update-series-config",
      seriesItems: series,
    });
  }

  /** The worker packs the datasets */
  public async getViewportDatasets(
    viewport: Immutable<Viewport>,
  ): Promise<GetViewportDatasetsResult<Dataset | PackedDataset>> {
    await this.#flushPendingDispatch();

    return await this.#call(async (remote) => await remote.getViewportDatasets(viewport));
  }

  public async getDerivedValuesAt(x: number): Promise<readonly unknown[]> {
    await this.#flushPendingDispatch();
    return await this.#call(async (remote) => await remote.getDerivedValuesAt(x));
  }

  public async getDataXRange(): Promise<Bounds1D | undefined> {
    await this.#flushPendingDispatch();
    return await this.#call(async (remote) => await remote.getDataXRange());
  }

  public async getCsvData(xRange?: Immutable<Bounds1D>): Promise<CsvDataset[]> {
    await this.#flushPendingDispatch();
    return await this.#call(async (remote) => await remote.getCsvData(xRange));
  }

  public async getRangeStats(xRange: Immutable<Bounds1D>): Promise<RangeStat[]> {
    await this.#flushPendingDispatch();
    return await this.#call(async (remote) => await remote.getRangeStats(xRange));
  }

  /** Send queued updates to the worker so reads see the latest series and data */
  async #flushPendingDispatch(): Promise<void> {
    const dispatch = this.#pendingDispatch;
    if (dispatch.length > 0) {
      this.#pendingDispatch = [];
      await this.#call(async (remote) => {
        await remote.applyActions(dispatch);
      });
    }
  }
}

export function readMessagePathItems(
  events: Immutable<MessageEvent[]>,
  config: Immutable<Pick<SeriesItem, "parsed" | "timestampMethod" | "timestampParsed">>,
  startTime: Immutable<Time>,
  topicArgs?: TopicArgIndex,
): DataItem[] {
  const { parsed: path, timestampMethod, timestampParsed } = config;
  const out = [];
  for (const event of events) {
    if (event.topic !== path.topicName) {
      continue;
    }

    const timestamp = getSeriesTimestamp(event, timestampMethod, timestampParsed);
    if (!timestamp) {
      continue;
    }
    const headerStamp = getTimestampForMessage(event.message);
    const xValue = toSec(subtractTime(timestamp, startTime));

    const items = simpleGetMessagePathDataItems(event, path, topicArgs);
    for (const item of items) {
      const datum = resolveChartDatum(item);
      if (!datum) {
        continue;
      }

      out.push({
        x: xValue,
        y: datum.y,
        receiveTime: event.receiveTime,
        headerStamp,
        value: datum.value,
      });
    }
  }

  return out;
}
