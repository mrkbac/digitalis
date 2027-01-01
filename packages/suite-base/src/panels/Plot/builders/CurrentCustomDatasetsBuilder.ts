// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as _ from "lodash-es";

import { filterMap } from "@digitalis/den/collection";
import { constantPathValues, isConstantPath, MessagePath } from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";
import { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";
import { simpleGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/simpleGetMessagePathDataItems";
import type { Bounds1D } from "@digitalis/suite-base/components/TimeBasedChart/types";
import { PlayerState } from "@digitalis/suite-base/players/types";

import { getChartValue, isChartValue, resolveChartDatum } from "../utils/datum";
import { computeRangeStats, RangeStat } from "../utils/rangeStats";
import {
  CsvDataset,
  GetViewportDatasetsResult,
  HandlePlayerStateResult,
  IDatasetsBuilder,
  SeriesConfigKey,
  SeriesItem,
} from "./IDatasetsBuilder";
import { CurrentFrameSeriesItem } from "./types";
import { buildCsvDatasets, buildViewportDatasets, lastMatchingTopic, setSeries } from "./utils";

const chartValues = (items: readonly unknown[]): number[] =>
  filterMap(items, (item) => (isChartValue(item) ? getChartValue(item) : undefined));

/**
 * CurrentCustomDatasetsBuilder builds datasets from a custom x-axis message path and
 * y-axis message path. It uses only the latest message for each path to build the datasets.
 */
export class CurrentCustomDatasetsBuilder implements IDatasetsBuilder {
  #xParsedPath?: Immutable<MessagePath>;

  public readonly topicArgs = new TopicArgIndex();

  public getXPath(): Immutable<MessagePath> | undefined {
    return this.#xParsedPath && isConstantPath(this.#xParsedPath) ? undefined : this.#xParsedPath;
  }

  #xValues: number[] = [];

  #seriesByKey = new Map<SeriesConfigKey, CurrentFrameSeriesItem>();
  #pathsWithMismatchedDataLengths = new Set<string>();

  // Process the latest messages from the player state to extract any updated x or y values
  //
  // Datasets are built when y-values arrive though this could be expanded to also build
  // when x-values arrive.
  public handlePlayerState(state: Immutable<PlayerState>): HandlePlayerStateResult | undefined {
    const activeData = state.activeData;
    if (!activeData || !this.#xParsedPath) {
      return;
    }

    const msgEvents = activeData.messages;
    if (msgEvents.length === 0) {
      return;
    }

    this.topicArgs.addFrame(msgEvents);
    let datasetsChanged = false;
    {
      const msgEvent = lastMatchingTopic(msgEvents, this.#xParsedPath.topicName);
      if (msgEvent) {
        const items = simpleGetMessagePathDataItems(msgEvent, this.#xParsedPath, this.topicArgs);

        datasetsChanged ||= items.length > 0;
        this.#xValues = chartValues(items);
      }
    }

    for (const series of this.#seriesByKey.values()) {
      const msgEvent = lastMatchingTopic(msgEvents, series.parsed.topicName);
      if (!msgEvent) {
        continue;
      }

      const items = simpleGetMessagePathDataItems(msgEvent, series.parsed, this.topicArgs);
      // The data is replaced, also when no values resolve
      datasetsChanged = true;

      // One constant is the x of every value
      const xValues =
        isConstantPath(this.#xParsedPath) && this.#xValues.length === 1
          ? items.map(() => this.#xValues[0]!)
          : this.#xValues;
      const pathItems = filterMap(items, (item, idx) => {
        const datum = resolveChartDatum(item);
        if (!datum) {
          return;
        }

        return {
          x: xValues[idx] ?? NaN,
          y: datum.y,
          receiveTime: msgEvent.receiveTime,
          value: datum.value,
        };
      });

      if (pathItems.length === xValues.length) {
        this.#pathsWithMismatchedDataLengths.delete(series.messagePath);
      } else {
        this.#pathsWithMismatchedDataLengths.add(series.messagePath);
      }

      series.dataset.data = pathItems;
    }

    return {
      range: undefined,
      datasetsChanged,
    };
  }

  public setXPath(path: Immutable<MessagePath> | undefined): void {
    if (_.isEqual(path, this.#xParsedPath)) {
      return;
    }

    // When the x-path changes we clear any existing data from the datasets
    this.#xParsedPath = path;
    if (path && isConstantPath(path)) {
      this.#xValues = chartValues(constantPathValues(path));
    }
    for (const series of this.#seriesByKey.values()) {
      series.dataset.data = [];
    }
    this.#pathsWithMismatchedDataLengths.clear();
  }

  public setSeries(series: Immutable<SeriesItem[]>): void {
    this.#seriesByKey = setSeries(this.#seriesByKey, series);
  }

  // We don't use the viewport because we do not do any downsampling on the assumption that
  // one message won't produce so many points that we need to downsample.
  //
  // If that assumption changes then downsampling can be revisited.
  public async getViewportDatasets(): Promise<GetViewportDatasetsResult> {
    return buildViewportDatasets(this.#seriesByKey, this.#pathsWithMismatchedDataLengths);
  }

  public async getRangeStats(xRange: Immutable<Bounds1D>): Promise<RangeStat[]> {
    return computeRangeStats(await this.getCsvData(xRange), xRange);
  }

  public async getCsvData(xRange?: Immutable<Bounds1D>): Promise<CsvDataset[]> {
    return buildCsvDatasets(this.#seriesByKey, xRange);
  }
}
