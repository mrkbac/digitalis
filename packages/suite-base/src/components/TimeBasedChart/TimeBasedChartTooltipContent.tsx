// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import cx from "clsx";
import * as _ from "lodash-es";
import { Fragment, PropsWithChildren, useMemo } from "react";

import { Immutable } from "@digitalis/suite";
import Stack from "@digitalis/suite-base/components/Stack";
import { iconSize } from "@digitalis/theme";
import { SwatchIcon } from "@digitalis/theme/src/icons";

import classes from "./TimeBasedChartTooltipContent.module.css";

export type TimeBasedChartTooltipData = {
  configIndex: number;
  value: number | bigint | boolean | string;
  constantName?: string;
  /** Seconds since this sample, when it is the last one before the cursor rather than under it. */
  ageSec?: number;
};

/** "0.4s ago" for a sample that is not under the cursor */
function formatAge(ageSec: number | undefined): string | undefined {
  return ageSec == undefined
    ? undefined
    : `${ageSec < 10 ? ageSec.toFixed(1) : ageSec.toFixed(0)}s ago`;
}

type Props = Immutable<{
  colorsByConfigIndex?: Record<string, undefined | string>;
  content: TimeBasedChartTooltipData[];
  /** Line above the values, e.g. how long ago the hovered time was */
  header?: string;
  labelsByConfigIndex?: Record<string, undefined | string>;
  // Flag indicating the containing chart has multiple datasets
  multiDataset: boolean;
}>;

function OverflowMessage(): React.JSX.Element {
  return <div className={classes.overflow}>&lt;multiple values under cursor&gt;</div>;
}

export default function TimeBasedChartTooltipContent(
  props: PropsWithChildren<Props>,
): React.ReactElement {
  const {
    colorsByConfigIndex: colorsByDatasetIndex,
    content,
    header,
    labelsByConfigIndex: labelsByDatasetIndex,
    multiDataset,
  } = props;

  // Compute whether there are multiple items for the dataset so we can show the user
  // a message informing them about the multiple items.
  //
  // We do not actually show all the items to keep the tooltip size sane.
  const sortedItems = useMemo(() => {
    // for single dataset plots we don't care about grouping by path - there is only one path
    if (!multiDataset) {
      return [];
    }

    const out = new Map<
      number,
      { tooltip: TimeBasedChartTooltipData; hasMultipleValues: boolean }
    >();

    // group items by path
    for (const item of content) {
      const datasetIndex = item.configIndex;
      const existing = out.get(datasetIndex);
      if (existing) {
        existing.hasMultipleValues = true;
        continue;
      }

      out.set(datasetIndex, {
        tooltip: item,
        hasMultipleValues: false,
      });
    }

    // Sort by datasetIndex to keep the displayed values in the same order as the settings
    return _.sortBy([...out.entries()], ([, items]) => items.tooltip.configIndex);
  }, [content, multiDataset]);

  // If the chart contains only one dataset, we don't need to render the dataset label - saving space
  //
  // We cannot detect this from the content since content is only what is actively hovered which may
  // not include all datasets
  if (!multiDataset) {
    const tooltip = content[0];
    if (!tooltip) {
      return <></>;
    }

    const value =
      typeof tooltip.value === "string"
        ? tooltip.value
        : typeof tooltip.value === "bigint"
          ? tooltip.value.toString()
          : JSON.stringify(tooltip.value);

    return (
      <Stack className={classes.root} data-testid="TimeBasedChartTooltipContent">
        {header != undefined && <div className={classes.header}>{header}</div>}
        <div className={cx(tooltip.ageSec != undefined && classes.stale)}>
          {value}
          {tooltip.constantName != undefined ? ` (${tooltip.constantName})` : ""}
          {tooltip.ageSec != undefined ? ` · ${formatAge(tooltip.ageSec)}` : ""}
        </div>
        {content.length > 1 && <OverflowMessage />}
      </Stack>
    );
  }

  return (
    <div className={cx(classes.root, classes.grid)} data-testid="TimeBasedChartTooltipContent">
      {header != undefined && <div className={classes.header}>{header}</div>}
      {sortedItems.map(([datasetIndex, item], idx) => {
        const color = colorsByDatasetIndex?.[datasetIndex];
        const label = labelsByDatasetIndex?.[datasetIndex];
        const tooltip = item.tooltip;
        const value =
          typeof tooltip.value === "string"
            ? tooltip.value
            : typeof tooltip.value === "bigint"
              ? tooltip.value.toString()
              : JSON.stringify(tooltip.value);

        return (
          <Fragment key={idx}>
            {color ? (
              <SwatchIcon
                style={{ fontSize: iconSize.small }}
                className={classes.icon}
                htmlColor={color}
              />
            ) : (
              <span className={classes.colorIconReplacement} />
            )}
            <div className={classes.path}>{label ?? ""}</div>
            <div className={cx(classes.value, tooltip.ageSec != undefined && classes.stale)}>
              {value}
              {tooltip.constantName != undefined ? ` (${tooltip.constantName})` : ""}
              {tooltip.ageSec != undefined ? ` · ${formatAge(tooltip.ageSec)}` : ""}
            </div>
            {item.hasMultipleValues && <OverflowMessage />}
          </Fragment>
        );
      })}
    </div>
  );
}
