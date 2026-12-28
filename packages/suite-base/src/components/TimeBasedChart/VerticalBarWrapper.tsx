// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { CSSProperties, useMemo } from "react";

import { RpcScales } from "@digitalis/suite-base/components/Chart/types";

import classes from "./VerticalBarWrapper.module.css";

type VerticalBarWrapperProps = {
  scales?: RpcScales;
  xValue?: number;
};

export function VerticalBarWrapper({
  children,
  scales,
  xValue,
}: React.PropsWithChildren<VerticalBarWrapperProps>): React.JSX.Element {
  const positionX = useMemo(() => {
    const xScale = scales?.x;
    if (!xScale || xValue == undefined) {
      return;
    }

    const pixels = xScale.pixelMax - xScale.pixelMin;
    const range = xScale.max - xScale.min;

    if (pixels === 0 || range === 0) {
      return;
    }

    const pos = (xValue - xScale.min) / (range / pixels) + xScale.pixelMin;
    // don't show hoverbar if it falls outsize our boundary
    if (pos < xScale.pixelMin || pos > xScale.pixelMax) {
      return;
    }
    return pos;
  }, [scales?.x, xValue]);

  const style = useMemo((): CSSProperties => {
    if (positionX == undefined || isNaN(positionX)) {
      return { visibility: "hidden", transform: undefined };
    }
    return { visibility: "visible", transform: `translateX(${positionX}px)` };
  }, [positionX]);

  return (
    <div className={classes.root} style={style}>
      {children}
    </div>
  );
}
