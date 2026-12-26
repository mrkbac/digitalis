// SPDX-License-Identifier: MPL-2.0

import CloseIcon from "@mui/icons-material/Close";
import { IconButton, Paper } from "@mui/material";
import * as _ from "lodash-es";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { fontMonospace } from "@digitalis/theme";

import type { InputEvents } from "./Input";
import type { Renderer } from "./Renderer";
import type { ImagePixel } from "./renderables/ImageMode/types";
import type { PixelValue } from "./renderables/Images/pixelValue";

/** While images play, the numbers change at most this often, so they stay readable and cheap */
const PLAYBACK_INTERVAL_MS = 100;
const HOVER_INTERVAL_MS = 33;
/** A touch held longer than this opens the image menu instead of picking a pixel */
const LONG_PRESS_MS = 500;
/** Clicking this close to the marker removes it */
const UNPIN_PX = { mouse: 6, touch: 16 };
const MIN_MARKER_PX = 11;

const useStyles = makeStyles()((theme) => ({
  root: { position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none" },
  // Sized by the panel, so the readout can make room for the reset view button
  container: { position: "absolute", inset: 0, containerType: "inline-size" },
  marker: {
    position: "absolute",
    top: 0,
    left: 0,
    boxSizing: "border-box",
    border: "1px solid #fff",
    outline: "1px solid #000",
  },
  readout: {
    position: "absolute",
    left: theme.spacing(1),
    bottom: theme.spacing(1),
    padding: theme.spacing(0.5, 1),
    fontFamily: fontMonospace,
    fontSize: theme.typography.caption.fontSize,
    lineHeight: 1.5,
    whiteSpace: "pre",
    ...(theme.palette.mode === "dark" && { border: `1px solid ${theme.palette.divider}` }),
    "@container (max-width: 320px)": { bottom: theme.spacing(6) },
  },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  row: { display: "flex", alignItems: "center", gap: "1ch" },
  name: { color: theme.palette.text.secondary },
  swatch: {
    width: 12,
    height: 12,
    borderRadius: 2,
    border: `1px solid ${theme.palette.divider}`,
    "@container (max-width: 200px)": { display: "none" },
  },
  // A finger-sized button that doesn't make its row taller
  close: { pointerEvents: "auto", padding: theme.spacing(1), margin: theme.spacing(-1) },
}));

type Reading = {
  pixel: ImagePixel;
  /** The last value read; it keeps the layout while no image is shown */
  value: PixelValue | undefined;
  isCurrent: boolean;
  isPinned: boolean;
};

/** Widest text of each number type, so the readout never changes size with the value */
function numberWidth(encoding: string): number {
  return encoding === "32FC1" ? "-1.234567e-10".length : encoding.includes("16") ? 5 : 3;
}

/** A float32 has about 7 significant digits; the rest is noise from widening it to a double */
function formatNumberValue({ value, encoding }: Extract<PixelValue, { type: "number" }>): string {
  return String(encoding === "32FC1" ? Number(value.toPrecision(7)) : value);
}

function PixelValueRow({ value, isCurrent }: Pick<Reading, "value" | "isCurrent">) {
  const { classes } = useStyles();
  if (!value) {
    return <div className={classes.row}>–</div>;
  }
  if (value.type === "number") {
    const text = isCurrent ? formatNumberValue(value) : "–";
    return (
      <div className={classes.row}>
        <span data-testid="pixel-value">{text.padEnd(numberWidth(value.encoding))}</span>
        <span className={classes.name}>{value.unit ?? value.encoding}</span>
      </div>
    );
  }
  const { r, g, b } = value;
  const channels = { R: r, G: g, B: b };
  return (
    <div className={classes.row}>
      <span
        className={classes.swatch}
        style={{ backgroundColor: isCurrent ? `rgb(${r}, ${g}, ${b})` : undefined }}
      />
      <span data-testid="pixel-value">
        {Object.entries(channels).map(([name, channel], i) => (
          <span key={name}>
            <span className={classes.name}>{i > 0 ? ` ${name}` : name}</span>{" "}
            {(isCurrent ? String(channel) : "–").padEnd(3)}
          </span>
        ))}
      </span>
    </div>
  );
}

/**
 * Shows the color or depth of the image pixel under the mouse, or of the one picked with a click or
 * tap, which stays marked and is read again as images arrive.
 */
export function PixelReadout({
  renderer,
  canvas,
  isInspecting,
}: {
  renderer: Renderer;
  canvas: HTMLCanvasElement | null;
  /** Clicks select objects instead */
  isInspecting: boolean;
}): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("threeDee");
  const [reading, setReading] = useState<Reading>();
  const markerRef = useRef<HTMLDivElement>(null);
  const unpinRef = useRef<() => void>(undefined);
  const isInspectingRef = useRef(isInspecting);
  useEffect(() => {
    isInspectingRef.current = isInspecting;
  }, [isInspecting]);

  useEffect(() => {
    const imageMode = renderer.getImageMode();
    if (!imageMode || !canvas) {
      return;
    }
    let pinned: ImagePixel | undefined;
    let pinnedBeforeTap: ImagePixel | undefined;
    let hoverCoords: { x: number; y: number } | undefined;
    let pressedAt = 0;
    let lastRefresh = -Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timerDue = Infinity;

    const moveMarker = () => {
      const marker = markerRef.current;
      if (!marker) {
        return;
      }
      const position = pinned && imageMode.pixelOnCanvas(pinned);
      marker.style.display = position ? "" : "none";
      if (position) {
        const size = Math.max(position.size, MIN_MARKER_PX);
        marker.style.width = marker.style.height = `${size}px`;
        marker.style.transform = `translate(${position.x - size / 2}px, ${position.y - size / 2}px)`;
      }
    };

    const refresh = () => {
      clearTimeout(timer);
      timerDue = Infinity;
      lastRefresh = performance.now();
      const image = imageMode.shownImage();
      if (pinned && image && !_.isEqual(image, _.omit(pinned, "x", "y"))) {
        pinned = undefined; // another topic or size: the same coordinates mean something else
      }
      const pixel =
        pinned ??
        (hoverCoords && !isInspectingRef.current ? imageMode.pixelAt(hoverCoords) : undefined);
      const value = pixel && imageMode.readPixel(pixel);
      setReading((previous) => {
        const next = pixel && {
          pixel,
          value: value ?? previous?.value,
          isCurrent: value != undefined,
          isPinned: pinned != undefined,
        };
        return _.isEqual(previous, next) ? previous : next;
      });
      moveMarker();
    };

    const refreshWithin = (intervalMs: number) => {
      const due = lastRefresh + intervalMs;
      const wait = due - performance.now();
      if (wait <= 0) {
        refresh();
      } else if (due < timerDue) {
        clearTimeout(timer);
        timerDue = due;
        timer = setTimeout(refresh, wait);
      }
    };

    const onEndFrame = () => {
      if (pinned) {
        moveMarker();
      }
      if (pinned || hoverCoords) {
        refreshWithin(PLAYBACK_INTERVAL_MS);
      }
    };
    const onMouseDown: InputEvents["mousedown"] = (_coords, _world, event) => {
      pressedAt = event.timeStamp;
    };
    const onMouseMove: InputEvents["mousemove"] = ({ x, y }, _world, event) => {
      if ((event as PointerEvent).pointerType !== "touch") {
        hoverCoords = { x, y };
        if (!pinned) {
          refreshWithin(HOVER_INTERVAL_MS);
        }
      }
    };
    const onPointerLeave = () => {
      if (hoverCoords) {
        hoverCoords = undefined;
        refresh();
      }
    };
    const onClick: InputEvents["click"] = (coords, _world, event) => {
      const isTouch = (event as PointerEvent).pointerType === "touch";
      if (isInspectingRef.current || (isTouch && event.timeStamp - pressedAt > LONG_PRESS_MS)) {
        return;
      }
      pinnedBeforeTap = pinned;
      const marker = pinned && imageMode.pixelOnCanvas(pinned);
      const isOnMarker =
        marker != undefined &&
        Math.hypot(marker.x - coords.x, marker.y - coords.y) <=
          Math.max(marker.size / 2, isTouch ? UNPIN_PX.touch : UNPIN_PX.mouse);
      pinned = isOnMarker ? undefined : imageMode.pixelAt(coords);
      refresh();
    };
    // The first tap of a double tap, which zooms, was not meant to pick a pixel
    const onDoubleTap = () => {
      if (!isInspectingRef.current) {
        pinned = pinnedBeforeTap;
        refresh();
      }
    };
    unpinRef.current = () => {
      pinned = undefined;
      hoverCoords = undefined;
      refresh();
    };

    const { input } = renderer;
    input.on("mousedown", onMouseDown);
    input.on("mousemove", onMouseMove);
    input.on("click", onClick);
    input.on("doubletap", onDoubleTap);
    renderer.on("endFrame", onEndFrame);
    canvas.addEventListener("pointerleave", onPointerLeave);
    return () => {
      clearTimeout(timer);
      input.off("mousedown", onMouseDown);
      input.off("mousemove", onMouseMove);
      input.off("click", onClick);
      input.off("doubletap", onDoubleTap);
      renderer.off("endFrame", onEndFrame);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      pinned = undefined;
      moveMarker();
      setReading(undefined);
    };
  }, [renderer, canvas]);

  const pixel = reading?.pixel;
  return (
    <div className={classes.root}>
      <div
        ref={markerRef}
        className={classes.marker}
        style={{ display: "none" }}
        data-testid="pixel-marker"
      />
      {reading && pixel && (
        <div className={classes.container}>
          <Paper className={classes.readout} elevation={4} data-testid="pixel-readout">
            <div className={classes.header}>
              <div data-testid="pixel-position">
                <span className={classes.name}>x</span>{" "}
                {String(pixel.x).padEnd(String(pixel.width).length)}{" "}
                <span className={classes.name}>y</span>{" "}
                {String(pixel.y).padEnd(String(pixel.height).length)}
              </div>
              <IconButton
                className={classes.close}
                size="small"
                aria-label={t("pixelReadoutClose")}
                // Keeps its room, so picking a pixel doesn't resize the readout
                style={{ visibility: reading.isPinned ? undefined : "hidden" }}
                onClick={() => unpinRef.current?.()}
              >
                <CloseIcon style={{ fontSize: 16 }} />
              </IconButton>
            </div>
            <PixelValueRow value={reading.value} isCurrent={reading.isCurrent} />
          </Paper>
        </div>
      )}
    </div>
  );
}
