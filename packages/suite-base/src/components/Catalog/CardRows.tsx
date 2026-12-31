// SPDX-License-Identifier: MPL-2.0

import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import * as _ from "lodash-es";
import { useLayoutEffect, useRef, useState } from "react";

import classes from "./CardRows.module.css";
import { CatalogRecording } from "./types";

const MIN_CARD_WIDTH = 280;
const GAP = 16;
/** Padding and border of a card at both sides. */
const CARD_INSET = 18;

/**
 * Cards in as many columns as fit. Only those on screen exist, because there can be thousands.
 * All of them need the same height besides their 16:9 picture.
 */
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
  const [captionHeight, setCaptionHeight] = useState(62);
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
  const pictureHeight = ((cardWidth - CARD_INSET) * 9) / 16;
  const rowHeight = pictureHeight + captionHeight;
  const selectedIndex = recordings.findIndex(({ id }) => id === selectedId);
  const virtualizer = useVirtualizer({
    count: width > 0 ? Math.ceil(recordings.length / columns) : 0,
    getScrollElement: () => gridRef.current,
    estimateSize: () => rowHeight,
    gap: GAP,
    overscan: 2,
    // The selected card keeps the keyboard focus wherever it is
    rangeExtractor: (range) => {
      const visible = defaultRangeExtractor(range);
      return selectedIndex < 0
        ? visible
        : _.sortBy(_.uniq([...visible, Math.floor(selectedIndex / columns)]));
    },
  });

  const rows = virtualizer.getVirtualItems();
  useLayoutEffect(() => {
    const height = rowsRef.current!.firstElementChild?.getBoundingClientRect().height ?? 0;
    if (height > pictureHeight) {
      setCaptionHeight(Math.round(height - pictureHeight)); // differs with the font
    }
  }, [pictureHeight, rows.length]);

  // When the cards get another size, such as next to the details, the selected card stays where it
  // was on screen, or else the first visible one
  const lastSelectedRef = useRef(selectedIndex);
  const layoutRef = useRef<{ columns: number; rowHeight: number; anchor?: number }>({
    columns,
    rowHeight,
  });
  useLayoutEffect(() => {
    const before = layoutRef.current;
    virtualizer.measure();
    if (
      before.anchor == undefined ||
      (before.columns === columns && before.rowHeight === rowHeight)
    ) {
      return;
    }
    const moved =
      Math.floor(before.anchor / columns) * (rowHeight + GAP) -
      Math.floor(before.anchor / before.columns) * (before.rowHeight + GAP);
    // Already as high as it will be, or the browser stops scrolling at the old end
    rowsRef.current!.style.height = `${virtualizer.options.count * (rowHeight + GAP)}px`;
    virtualizer.scrollToOffset(Math.max(0, (virtualizer.scrollOffset ?? 0) + moved));
  }, [virtualizer, rowHeight, columns]);
  useLayoutEffect(() => {
    if (selectedIndex >= 0) {
      lastSelectedRef.current = selectedIndex; // closing the details unselects it first
    }
    const { range } = virtualizer;
    const selected = lastSelectedRef.current;
    const isSelectedVisible =
      range != undefined &&
      selected >= 0 &&
      _.inRange(Math.floor(selected / columns), range.startIndex, range.endIndex + 1);
    layoutRef.current = {
      columns,
      rowHeight,
      anchor: isSelectedVisible ? selected : (range?.startIndex ?? 0) * columns,
    };
  });

  return (
    <div ref={rowsRef} className={classes.rows} style={{ height: virtualizer.getTotalSize() }}>
      {rows.flatMap((row) =>
        _.range(row.index * columns, Math.min((row.index + 1) * columns, recordings.length)).map(
          (index) => (
            <div
              key={recordings[index]!.id}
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
