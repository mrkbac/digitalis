// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { IconButton, Paper } from "@digitalis/suite-base/ui";
import { findShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";
import { iconSize } from "@digitalis/theme";
import { CloseIcon } from "@digitalis/theme/src/icons";

import classes from "./PixelReadout.module.css";
import type { Renderer } from "./Renderer";
import type { ImagePixel } from "./renderables/ImageMode/types";
import type { PixelValue } from "./renderables/Images/pixelValue";
import { IMAGE_SHORTCUTS } from "./shortcuts";

/** While images play, the numbers change at most this often, so they stay readable and cheap */
const REFRESH_INTERVAL_MS = 100;
const MIN_MARKER_PX = 11;

type Reading = {
  /** The last value read; it keeps the layout while no image is shown */
  value: PixelValue | undefined;
  isCurrent: boolean;
};

/** Widest text of each number type, so the readout never changes size with the value */
function numberWidth(encoding: string): number {
  return encoding === "32FC1" ? "-1.234567e-10".length : encoding.includes("16") ? 5 : 3;
}

/** A float32 has about 7 significant digits; the rest is noise from widening it to a double */
function formatNumberValue({ value, encoding }: Extract<PixelValue, { type: "number" }>): string {
  return String(encoding === "32FC1" ? Number(value.toPrecision(7)) : value);
}

function PixelValueRow({ value, isCurrent }: Reading) {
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
 * Marks an image pixel and shows its color or depth, read again as images arrive. Opened from the
 * image's menu; takes no clicks or drags from the image.
 */
export function PixelReadout({
  renderer,
  pixel,
  onClose,
}: {
  renderer: Renderer;
  pixel: ImagePixel;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("threeDee");
  const [reading, setReading] = useState<Reading>({ value: undefined, isCurrent: false });
  const markerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const imageMode = renderer.getImageMode();
    if (!imageMode) {
      return;
    }
    let lastRefresh = -Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const moveMarker = () => {
      const marker = markerRef.current;
      if (!marker) {
        return;
      }
      const position = imageMode.pixelOnCanvas(pixel);
      marker.style.display = position ? "" : "none";
      if (position) {
        const size = Math.max(position.size, MIN_MARKER_PX);
        marker.style.width = marker.style.height = `${size}px`;
        marker.style.transform = `translate(${position.x - size / 2}px, ${position.y - size / 2}px)`;
      }
    };

    const refresh = () => {
      timer = undefined;
      lastRefresh = performance.now();
      const image = imageMode.shownImage();
      if (image && !_.isEqual(image, _.omit(pixel, "x", "y"))) {
        onClose(); // another topic or size: the same coordinates mean something else
        return;
      }
      const value = imageMode.readPixel(pixel);
      setReading((previous) => {
        const next = { value: value ?? previous.value, isCurrent: value != undefined };
        return _.isEqual(previous, next) ? previous : next;
      });
    };

    const onEndFrame = () => {
      moveMarker();
      timer ??= setTimeout(
        refresh,
        Math.max(0, lastRefresh + REFRESH_INTERVAL_MS - performance.now()),
      );
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        // Only the panel under the pointer reacts, and not while typing somewhere
        renderer.gl.domElement.parentElement?.matches(":hover") === true &&
        target?.tagName !== "INPUT" &&
        target?.tagName !== "TEXTAREA" &&
        target?.isContentEditable !== true &&
        findShortcut(IMAGE_SHORTCUTS, event)?.id === "image.stopReadingPixel"
      ) {
        onClose();
      }
    };

    moveMarker();
    refresh();
    renderer.on("endFrame", onEndFrame);
    const { ownerWindow } = renderer;
    ownerWindow.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timer);
      renderer.off("endFrame", onEndFrame);
      ownerWindow.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, pixel, renderer]);

  return (
    <div className={classes.root}>
      <div
        ref={markerRef}
        className={classes.marker}
        style={{ display: "none" }}
        data-testid="pixel-marker"
      />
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
              onClick={onClose}
            >
              <CloseIcon style={{ fontSize: iconSize.base }} />
            </IconButton>
          </div>
          <PixelValueRow value={reading.value} isCurrent={reading.isCurrent} />
        </Paper>
      </div>
    </div>
  );
}
