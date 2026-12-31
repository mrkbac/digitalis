// SPDX-License-Identifier: MPL-2.0

import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import * as _ from "lodash-es";
import { useLayoutEffect, useRef, useState } from "react";

import classes from "./CardRows.module.css";
import { CatalogRecording } from "./types";

const MIN_CARD_WIDTH = 280;
const GAP = 16;
/** Padding and border of a card at both sides, and its height besides the 16:9 thumbnail. */
const CARD_INSET = 18;
const CAPTION_HEIGHT = 62;

/** Cards in as many columns as fit. Only those on screen exist, because there can be thousands. */
export function CardRows({
  recordings,
  selectedId,
  gridRef,
  children,
}: {
  recordings: readonly CatalogRecording[];
  selectedId: string | undefined;
  /** The element that scrolls. */
  gridRef: React.RefObject<HTMLDivElement | null>;
  children: (recording: CatalogRecording) => React.JSX.Element;
}): React.JSX.Element {
  const rowsRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = rowsRef.current!;
    const update = () => {
      // 0 while a phone shows the details instead; the grid keeps its place meanwhile
      if (element.clientWidth > 0) {
        setWidth(element.clientWidth);
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const columns = Math.max(1, Math.floor((width + GAP) / (MIN_CARD_WIDTH + GAP)));
  const cardWidth = (width - GAP * (columns - 1)) / columns;
  const rowHeight = ((cardWidth - CARD_INSET) * 9) / 16 + CAPTION_HEIGHT;
  const selectedIndex = recordings.findIndex(({ id }) => id === selectedId);
  const virtualizer = useVirtualizer({
    count: width > 0 ? Math.ceil(recordings.length / columns) : 0,
    getScrollElement: () => gridRef.current,
    estimateSize: () => rowHeight, // measured once it is on screen
    gap: GAP,
    overscan: 2,
    useAnimationFrameWithResizeObserver: true,
    // The selected card keeps the keyboard focus wherever it is
    rangeExtractor: (range) => {
      const rows = defaultRangeExtractor(range);
      return selectedIndex < 0
        ? rows
        : _.sortBy(_.uniq([...rows, Math.floor(selectedIndex / columns)]));
    },
  });

  // When the number of columns changes, such as next to the details, the selected card stays where
  // it was on screen, or else the first visible one
  const lastSelectedRef = useRef(selectedIndex);
  useLayoutEffect(() => {
    if (selectedIndex >= 0) {
      lastSelectedRef.current = selectedIndex; // closing the details unselects it first
    }
  }, [selectedIndex]);
  const layoutRef = useRef({ columns, rowHeight, range: virtualizer.range });
  useLayoutEffect(() => {
    const before = layoutRef.current;
    virtualizer.measure();
    if (before.columns === columns || !before.range) {
      return;
    }
    const { startIndex, endIndex } = before.range;
    const selected = lastSelectedRef.current;
    const selectedRow = Math.floor(selected / before.columns);
    const isSelectedVisible = selected >= 0 && _.inRange(selectedRow, startIndex, endIndex + 1);
    const anchor = isSelectedVisible ? selected : startIndex * before.columns;
    const moved =
      Math.floor(anchor / columns) * (rowHeight + GAP) -
      Math.floor(anchor / before.columns) * (before.rowHeight + GAP);
    // Already as high as it will be, or the browser stops scrolling at the old end
    rowsRef.current!.style.height = `${virtualizer.options.count * (rowHeight + GAP)}px`;
    virtualizer.scrollToOffset(Math.max(0, (virtualizer.scrollOffset ?? 0) + moved));
  }, [virtualizer, rowHeight, columns]);
  useLayoutEffect(() => {
    layoutRef.current = { columns, rowHeight, range: virtualizer.range };
  });

  return (
    <div ref={rowsRef} className={classes.rows} style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().flatMap((row) =>
        _.range(row.index * columns, Math.min((row.index + 1) * columns, recordings.length)).map(
          (index) => (
            <div
              key={recordings[index]!.id}
              ref={index % columns === 0 ? virtualizer.measureElement : undefined}
              data-index={row.index}
              className={classes.card}
              style={{
                width: cardWidth,
                transform: `translate(${(index % columns) * (cardWidth + GAP)}px, ${row.start}px)`,
              }}
            >
              {children(recordings[index]!)}
            </div>
          ),
        ),
      )}
    </div>
  );
}
