// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as Comlink from "@foxglove/comlink";
import * as _ from "lodash-es";

import { pushAll } from "@digitalis/den/collection";
import { ComlinkWrap } from "@digitalis/den/worker";
import { constantPathValues, isConstantPath, MessagePath } from "@digitalis/message-path";
import { Immutable, MessageEvent, Time } from "@digitalis/suite";
import { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";
import { simpleGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/simpleGetMessagePathDataItems";
import { Bounds1D } from "@digitalis/suite-base/components/TimeBasedChart/types";
import { PlayerState } from "@digitalis/suite-base/players/types";
import { extendBounds1D, unionBounds1D } from "@digitalis/suite-base/types/Bounds";

import { resolveChartDatum } from "../utils/datum";
import { RangeStat } from "../utils/rangeStats";
import {
  CustomDatasetsBuilderImpl,
  UpdateDataAction,
  ValueItem,
} from "./CustomDatasetsBuilderImpl";
import {
  CsvDataset,
  EarlierRange,
  GetViewportDatasetsResult,
  HandlePlayerStateResult,
  IDatasetsBuilder,
  MessageRangeOptions,
  PlotPoint,
  SeriesItem,
  Viewport,
} from "./IDatasetsBuilder";
import { buildCurrentSeriesActions, buildFullSeriesActions, mergeAppends } from "./utils";

type CustomDatasetsSeriesItem = {
  config: Immutable<SeriesItem>;
};

// If the datasets builder is garbage collected we also need to cleanup the worker
// This registry ensures the worker is cleaned up when the builder is garbage collected
const registry = new FinalizationRegistry<() => void>((dispose) => {
  dispose();
});

export class CustomDatasetsBuilder implements IDatasetsBuilder {
  readonly #datasetsBuilderRemote: Comlink.Remote<Comlink.RemoteObject<CustomDatasetsBuilderImpl>>;
  #xParsedPath?: Immutable<MessagePath>;

  #pendingDispatch: Immutable<UpdateDataAction>[] = [];

  /** The messages of the last state handled, so a repeated state adds nothing */
  #lastMessages?: NonNullable<Immutable<PlayerState>["activeData"]>["messages"];

  #series: Immutable<CustomDatasetsSeriesItem[]> = [];

  #xCurrentBounds?: Bounds1D;
  #xFullBounds?: Bounds1D;

  #hasRangeSource: boolean = false;

  public readonly topicArgs = new TopicArgIndex();

  public getXPath(): Immutable<MessagePath> | undefined {
    return this.#xParsedPath;
  }

  readonly #dispose: () => void;
  #destroyed = false;

  public constructor() {
    const worker = new Worker(new URL("./CustomDatasetsBuilderImpl.worker", import.meta.url));
    const { remote, dispose } =
      ComlinkWrap<Comlink.RemoteObject<CustomDatasetsBuilderImpl>>(worker);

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
    fn: (remote: Comlink.Remote<Comlink.RemoteObject<CustomDatasetsBuilderImpl>>) => Promise<R>,
  ): Promise<R> {
    return await (this.#destroyed ? new Promise<R>(() => {}) : fn(this.#datasetsBuilderRemote));
  }

  public handlePlayerState(state: Immutable<PlayerState>): HandlePlayerStateResult | undefined {
    const activeData = state.activeData;
    if (!activeData) {
      return;
    }

    let datasetsChanged = false;

    // The same state can be handled again (a config change, another panel's subscription change):
    // its messages are appended already
    const msgEvents = activeData.messages === this.#lastMessages ? [] : activeData.messages;
    this.#lastMessages = activeData.messages;
    if (!this.#hasRangeSource && msgEvents.length > 0) {
      // Live: other topics' values arrive with the frames
      this.topicArgs.add(msgEvents);
      this.topicArgs.trimBefore(activeData.startTime);
      // Read the x-axis values.
      // No reset on seek: without a range source, accumulated x-axis data is irrecoverable
      // (same reasoning as y-axis series in buildCurrentSeriesActions).
      if (this.#xParsedPath) {
        const pathItems = readMessagePathItems(msgEvents, this.#xParsedPath, this.topicArgs);

        this.#pendingDispatch.push({
          type: "append-current-x",
          items: pathItems,
        });

        if (pathItems.length > 0) {
          datasetsChanged = true;
          this.#xCurrentBounds = computeBounds(this.#xCurrentBounds, pathItems);
        }
      }

      const { actions: seriesActions, datasetsChanged: seriesChanged } = buildCurrentSeriesActions(
        this.#series,
        (config) => readSeriesItems(msgEvents, config, this.topicArgs),
      );
      pushAll(this.#pendingDispatch, seriesActions);
      datasetsChanged ||= seriesChanged;
    }

    // Series with their own x path have x values outside the panel's x path bounds, so let the
    // chart fit the x-axis to all datasets.
    if (this.#series.some((series) => series.config.xParsed != undefined)) {
      return { range: undefined, datasetsChanged };
    }

    if (!this.#xCurrentBounds) {
      return {
        range: this.#xFullBounds ?? { min: 0, max: 1 },
        datasetsChanged,
      };
    }

    if (!this.#xFullBounds) {
      return {
        range: this.#xCurrentBounds,
        datasetsChanged,
      };
    }

    return {
      range: unionBounds1D(this.#xCurrentBounds, this.#xFullBounds),
      datasetsChanged,
    };
  }

  public handleMessageRange(
    messages: Immutable<MessageEvent[]>,
    options: MessageRangeOptions,
  ): void {
    this.#hasRangeSource = true;
    const topic = messages[0]?.topic;
    if (!topic) {
      return;
    }

    const into = options.earlier?.actions ?? this.#pendingDispatch;
    const isXBatch = options.readsXAxis !== false && topic === this.#xParsedPath?.topicName;

    if (isXBatch) {
      if (options.isReset) {
        this.#pendingDispatch.push({ type: "reset-full-x" });
        this.#xFullBounds = undefined;
      }
      if (this.#xParsedPath) {
        const pathItems = readMessagePathItems(messages, this.#xParsedPath, this.topicArgs);
        if (pathItems.length > 0) {
          this.#xFullBounds = computeBounds(this.#xFullBounds, pathItems);
          into.push({ type: "append-full-x", items: pathItems });
        }
      }
      // Series on the x-axis topic read the same batch below.
    }

    const actions = buildFullSeriesActions(this.#series, topic, options, (config) =>
      readSeriesItems(messages, config, this.topicArgs),
    );
    pushAll(into, actions);
  }

  public prependMessageRange(earlier: EarlierRange): void {
    pushAll(this.#pendingDispatch, mergeAppends(earlier.actions as Immutable<UpdateDataAction>[]));
  }

  public setXPath(path: Immutable<MessagePath> | undefined): void {
    if (_.isEqual(path, this.#xParsedPath)) {
      return;
    }

    this.#xParsedPath = path;
    this.#xFullBounds = undefined;
    this.#xCurrentBounds = undefined;

    this.#pendingDispatch.push({
      type: "reset-current-x",
    });

    this.#pendingDispatch.push({
      type: "reset-full-x",
    });
  }

  public setSeries(series: Immutable<SeriesItem[]>): void {
    this.#series = series.map((item) => ({ config: item }));

    this.#pendingDispatch.push({
      type: "update-series-config",
      seriesItems: series,
    });
  }

  public async getViewportDatasets(
    viewport: Immutable<Viewport>,
  ): Promise<GetViewportDatasetsResult> {
    await this.#flushPendingDispatch();

    return await this.#call(async (remote) => await remote.getViewportDatasets(viewport));
  }

  public async getPointsAt(time: Immutable<Time>): Promise<readonly (PlotPoint | undefined)[]> {
    await this.#flushPendingDispatch();
    return await this.#call(async (remote) => await remote.getPointsAt(time));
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
        await remote.updateData(dispatch);
      });
    }
  }
}

/** Y values of a series; a series with its own x path also gets its x values (see readXYItems). */
function readSeriesItems(
  events: Immutable<MessageEvent[]>,
  config: Immutable<SeriesItem>,
  topicArgs?: TopicArgIndex,
): ValueItem[] {
  return config.xParsed
    ? readXYItems(events, config.parsed, config.xParsed, topicArgs)
    : readMessagePathItems(events, config.parsed, topicArgs);
}

/**
 * Pairs x and y values read from the same message, by their index in that message. The x path must
 * be on the same topic as the y path, or a constant; values from other topics have no message to pair with.
 */
export function readXYItems(
  events: Immutable<MessageEvent[]>,
  yPath: Immutable<MessagePath>,
  xPath: Immutable<MessagePath>,
  topicArgs?: TopicArgIndex,
): ValueItem[] {
  const out: ValueItem[] = [];
  const constantX = isConstantPath(xPath) ? constantPathValues(xPath) : undefined;
  if (!constantX && xPath.topicName !== yPath.topicName) {
    return out;
  }
  for (const event of events) {
    if (event.topic !== yPath.topicName) {
      continue;
    }
    const yItems = simpleGetMessagePathDataItems(event, yPath, topicArgs);
    // One constant is the x of every value
    const xItems =
      constantX?.length === 1
        ? yItems.map(() => constantX[0])
        : (constantX ?? simpleGetMessagePathDataItems(event, xPath, topicArgs));
    for (let i = 0; i < yItems.length && i < xItems.length; ++i) {
      const yDatum = resolveChartDatum(yItems[i]);
      const xDatum = resolveChartDatum(xItems[i]);
      if (!yDatum || !xDatum) {
        continue;
      }
      out.push({
        x: xDatum.y,
        value: yDatum.y,
        originalValue: yDatum.value,
        receiveTime: event.receiveTime,
      });
    }
  }
  return out;
}

function readMessagePathItems(
  events: Immutable<MessageEvent[]>,
  path: Immutable<MessagePath>,
  topicArgs?: TopicArgIndex,
): ValueItem[] {
  const out = [];
  for (const event of events) {
    if (event.topic !== path.topicName) {
      continue;
    }

    const items = simpleGetMessagePathDataItems(event, path, topicArgs);
    for (const item of items) {
      const datum = resolveChartDatum(item);
      if (!datum) {
        continue;
      }

      out.push({
        value: datum.y,
        originalValue: datum.value,
        receiveTime: event.receiveTime,
      });
    }
  }

  return out;
}

function accumulateBounds(acc: Bounds1D, item: Immutable<ValueItem>) {
  extendBounds1D(acc, item.value);
  return acc;
}

function computeBounds(
  currentBounds: Immutable<Bounds1D> | undefined,
  items: Immutable<ValueItem[]>,
): Bounds1D {
  const itemBounds = items.reduce(accumulateBounds, {
    min: Number.MAX_VALUE,
    max: -Number.MAX_VALUE,
  });

  return unionBounds1D(
    currentBounds ?? { min: Number.MAX_VALUE, max: -Number.MAX_VALUE },
    itemBounds,
  );
}
