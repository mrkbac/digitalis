// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { TopicName } from "@digitalis/suite-base/components/TopicName";
import { Paper } from "@digitalis/suite-base/ui";

import { DetailTable } from "./DetailTable";
import classes from "./HoverTooltip.module.css";
import {
  HOVER_TOOLTIP_MAX_ENTITIES,
  HOVER_TOOLTIP_MAX_ROWS,
  HOVER_TOOLTIP_OFFSET_PX,
} from "./constants";
import { placeTooltipAxis, type TooltipSide } from "./helpers";
import type { HoverEntityInfo, HoverTooltipProperties } from "./types";

/**
 * Shows what is under the cursor, next to it. Never takes the mouse: it follows the cursor or is
 * gone. A click on the object itself shows the details that stay.
 */
export function HoverTooltip({
  entities,
  position,
  canvas,
}: HoverTooltipProperties): React.JSX.Element | null {
  return entities.length > 0 ? (
    <VisibleTooltip entities={entities} position={position} canvas={canvas} />
  ) : null;
}

/** Mounted for as long as something is hovered, so its width and side start over after that */
function VisibleTooltip({
  entities,
  position: { clientX, clientY },
  canvas,
}: HoverTooltipProperties): React.JSX.Element {
  const paperRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [sides, setSides] = useState<{ x: TooltipSide; y: TooltipSide }>({
    x: "after",
    y: "after",
  });

  // Measured before the browser paints, so it never shows at a wrong place
  useLayoutEffect(() => {
    const paper = paperRef.current!;
    // Above all else on the page: the panels next to this one would cover it. A panel in a tab
    // that isn't shown is off the page, which closes the popover and can't open one.
    if (paper.isConnected) {
      paper.showPopover();
    }
    const { offsetWidth, offsetHeight } = paper;
    setSize((previous) => {
      // Shorter values don't make it narrower: its edge would move with every point
      const width = Math.max(previous?.width ?? 0, offsetWidth);
      return previous?.width === width && previous.height === offsetHeight
        ? previous
        : { width, height: offsetHeight };
    });
  }, [entities]);

  const { innerWidth, innerHeight } = canvas?.ownerDocument.defaultView ?? window;
  const offset = HOVER_TOOLTIP_OFFSET_PX;
  const { width, height } = size ?? { width: 0, height: 0 };
  const x = placeTooltipAxis({
    cursor: clientX,
    size: width,
    end: innerWidth,
    offset,
    side: sides.x,
  });
  const y = placeTooltipAxis({
    cursor: clientY,
    size: height,
    end: innerHeight,
    offset,
    side: sides.y,
  });
  if (x.side !== sides.x || y.side !== sides.y) {
    setSides({ x: x.side, y: y.side });
  }

  return (
    <Paper
      ref={paperRef}
      popover="manual"
      className={classes.root}
      elevation={8}
      data-testid="hover-tooltip"
      style={{ left: x.start, top: y.start, minWidth: size?.width }}
    >
      {entities.slice(0, HOVER_TOOLTIP_MAX_ENTITIES).map((entity, index) => (
        <Entity key={index} entity={entity} />
      ))}
    </Paper>
  );
}

function Entity({
  entity: { topic, entityId, caption, rows },
}: {
  entity: HoverEntityInfo;
}): React.JSX.Element {
  const { t } = useTranslation("threeDee");
  const hidden = rows.length - HOVER_TOOLTIP_MAX_ROWS;
  return (
    <div className={classes.entity}>
      <span className={classes.title}>
        {topic === entityId ? <TopicName name={topic} /> : entityId}
      </span>
      {topic != undefined && topic !== entityId && (
        <span className={classes.caption}>
          <TopicName name={topic} />
        </span>
      )}
      {caption != undefined && <span className={classes.caption}>{caption}</span>}
      <DetailTable rows={rows.slice(0, HOVER_TOOLTIP_MAX_ROWS)} />
      {hidden > 0 && (
        <span className={classes.caption}>{t("hoverMoreValues", { count: hidden })}</span>
      )}
    </div>
  );
}
