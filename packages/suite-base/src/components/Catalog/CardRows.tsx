// SPDX-License-Identifier: MPL-2.0

import { useVirtualizer } from "@tanstack/react-virtual";
import * as _ from "lodash-es";
import { useLayoutEffect, useRef, useState } from "react";

import classes from "./CardRows.module.css";
import { CatalogRecording } from "./types";

const MIN_CARD_WIDTH = 280;
const GAP = 16;
/** Of a card, besides its 16:9 thumbnail; the real height is measured. */
const CAPTION_HEIGHT = 66;

/** Cards in as many columns as fit. Only those on screen exist, because there can be thousands. */
export function CardRows({
  recordings,
  gridRef,
  children,
}: {
  recordings: readonly CatalogRecording[];
  /** The element that scrolls. */
  gridRef: React.RefObject<HTMLDivElement | null>;
  children: (recording: CatalogRecording) => React.JSX.Element;
}): React.JSX.Element {
  const rowsRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = rowsRef.current!;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(() => {
      setWidth(element.clientWidth);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const columns = Math.max(1, Math.floor((width + GAP) / (MIN_CARD_WIDTH + GAP)));
  const cardWidth = (width - GAP * (columns - 1)) / columns;
  const virtualizer = useVirtualizer({
    count: width > 0 ? Math.ceil(recordings.length / columns) : 0,
    getScrollElement: () => gridRef.current,
    estimateSize: () => (cardWidth * 9) / 16 + CAPTION_HEIGHT,
    gap: GAP,
    overscan: 2,
    useAnimationFrameWithResizeObserver: true,
  });

  // The recordings on screen stay there when the width changes, such as next to the details
  const first = (virtualizer.range?.startIndex ?? 0) * columns;
  const firstRef = useRef(first);
  const columnsRef = useRef(columns);
  useLayoutEffect(() => {
    virtualizer.measure();
    if (columnsRef.current !== columns) {
      columnsRef.current = columns;
      virtualizer.scrollToIndex(Math.floor(firstRef.current / columns), { align: "start" });
    }
  }, [virtualizer, cardWidth, columns]);
  useLayoutEffect(() => {
    firstRef.current = first;
  });

  return (
    <div ref={rowsRef} className={classes.rows} style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((row) => (
        <div
          key={row.key}
          ref={virtualizer.measureElement}
          data-index={row.index}
          className={classes.row}
          style={{
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            transform: `translateY(${row.start}px)`,
          }}
        >
          {_.range(row.index * columns, Math.min((row.index + 1) * columns, recordings.length)).map(
            (index) => children(recordings[index]!),
          )}
        </div>
      ))}
    </div>
  );
}
