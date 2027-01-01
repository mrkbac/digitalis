// SPDX-License-Identifier: MPL-2.0

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useLatest } from "@digitalis/hooks";
import usePreventWheelDefault from "@digitalis/suite-base/hooks/usePreventWheelDefault";
import { Button, Typography } from "@digitalis/suite-base/ui";
import { listenForPan } from "@digitalis/suite-base/util/listenForPan";
import { listenForPinch } from "@digitalis/suite-base/util/listenForPinch";

import type { PlotCoordinator } from "./PlotCoordinator";
import classes from "./SeriesAdjustOverlay.module.css";
import type { YScale } from "./types";
import {
  fitTransform,
  formatTransform,
  SeriesTransform,
  shiftTransform,
  zoomTransform,
} from "./utils/seriesTransform";

const NO_TRANSFORM: SeriesTransform = { scale: 1, offset: 0 };
/** Drags shorter than this move nothing */
const MIN_DRAG_PX = 3;
/** How much one wheel step stretches the line */
const WHEEL_FACTOR = 1.1;

export type SeriesAdjustOverlayProps = {
  coordinator: Pick<
    PlotCoordinator,
    "getSeriesYAxis" | "getSeriesYRange" | "holdYAxes" | "releaseYAxes"
  >;
  configIndex: number;
  name: string;
  color: string;
  transform: SeriesTransform | undefined;
  onChange: (transform: SeriesTransform) => void;
  onDone: () => void;
};

/**
 * Scale and shift one series by hand: drag up or down to shift, scroll or pinch to scale around the
 * cursor. The y axes stand still meanwhile.
 */
export function SeriesAdjustOverlay({
  coordinator,
  configIndex,
  name,
  color,
  transform,
  onChange,
  onDone,
}: SeriesAdjustOverlayProps): React.JSX.Element {
  const { t } = useTranslation("plot");
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  usePreventWheelDefault(surface);

  /** Ahead of the props while moves come faster than renders */
  const current = useRef(transform ?? NO_TRANSFORM);
  useEffect(() => {
    current.current = transform ?? NO_TRANSFORM;
  }, [transform]);
  const latestOnChange = useLatest(onChange);

  const change = useCallback(
    (getNext: (transform: SeriesTransform, axis: YScale) => SeriesTransform) => {
      const axis = coordinator.getSeriesYAxis(configIndex);
      if (!axis) {
        return;
      }
      // Again each time: resetting the view releases the axes
      coordinator.holdYAxes();
      current.current = getNext(current.current, axis);
      latestOnChange.current(current.current);
    },
    [configIndex, coordinator, latestOnChange],
  );

  useEffect(() => {
    coordinator.holdYAxes();
    return () => {
      coordinator.releaseYAxes();
    };
  }, [coordinator]);

  useEffect(() => {
    if (!surface) {
      return;
    }
    const removePinch = listenForPinch(surface, ({ center, deltaY, scale }) => {
      const pixelY = center.y - surface.getBoundingClientRect().top;
      change((previous, axis) =>
        zoomTransform(shiftTransform(previous, axis, -deltaY), axis, scale, pixelY),
      );
    });
    let previousY = 0;
    const move = ({ deltaY }: { deltaY: number }) => {
      const pixels = previousY - deltaY;
      previousY = deltaY;
      change((previous, axis) => shiftTransform(previous, axis, pixels));
    };
    const removePan = listenForPan(surface, MIN_DRAG_PX, {
      onStart: (event) => {
        previousY = 0;
        move(event);
      },
      onMove: move,
      onEnd: () => {},
    });
    return () => {
      // Reverse order, so each restores the touch-action the other found
      removePan();
      removePinch();
    };
  }, [change, surface]);

  const handleWheel = (event: React.WheelEvent<HTMLElement>) => {
    // Shift+wheel arrives as deltaX on some platforms
    const delta = event.deltaY !== 0 ? event.deltaY : event.deltaX;
    if (delta === 0) {
      return;
    }
    const pixelY = event.clientY - event.currentTarget.getBoundingClientRect().top;
    change((previous, axis) =>
      zoomTransform(previous, axis, delta < 0 ? WHEEL_FACTOR : 1 / WHEEL_FACTOR, pixelY),
    );
  };

  const handleFit = async () => {
    const found = await coordinator.getSeriesYRange(configIndex);
    const fitted = found && fitTransform(found.axis, found.range);
    if (fitted) {
      change(() => fitted);
    }
  };

  return (
    <div className={classes.root}>
      {/* Beside the bar, not around it: a press on a button must not drag the line */}
      <div
        ref={setSurface}
        className={classes.surface}
        data-testid="plot-adjust-overlay"
        onWheel={handleWheel}
      />
      <div className={classes.bar} data-testid="plot-adjust-bar">
        <span className={classes.swatch} style={{ backgroundColor: color }} />
        <Typography variant="body2" noWrap className={classes.name} title={name}>
          {name}
        </Typography>
        <Typography variant="body2" data-testid="plot-adjust-value">
          {formatTransform(transform) || "×1"}
        </Typography>
        <Button
          size="small"
          title={t("adjustFitHelp")}
          onClick={() => {
            handleFit().catch((err: unknown) => {
              console.error(err);
            });
          }}
        >
          {t("adjustFit")}
        </Button>
        <Button
          size="small"
          disabled={transform == undefined}
          onClick={() => {
            change(() => NO_TRANSFORM);
          }}
        >
          {t("adjustReset")}
        </Button>
        <Button size="small" variant="contained" onClick={onDone}>
          {t("adjustDone")}
        </Button>
        <Typography variant="caption" color="textSecondary">
          {t("adjustHint")}
        </Typography>
      </div>
    </div>
  );
}
