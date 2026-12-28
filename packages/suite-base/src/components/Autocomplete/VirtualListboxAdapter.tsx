// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useVirtualizer } from "@tanstack/react-virtual";
import cx from "clsx";
import { FzfResultItem } from "fzf";
import React, { useEffect, useMemo, useRef } from "react";

import { AutocompleteItemRenderer } from "@digitalis/suite-base/components/Autocomplete/types";
import { HighlightChars } from "@digitalis/suite-base/components/HighlightChars";
import { AutocompleteOptionState as AutocompleteRenderOptionState } from "@digitalis/suite-base/ui";

import classes from "./VirtualListboxAdapter.module.css";

const Constants = Object.freeze({
  LISTBOX_PADDING: 8,
  ROW_HEIGHT: 26,
});

/** The type of each child component from the Autocomplete */
export type ListboxAdapterChild = [
  React.HTMLAttributes<HTMLLIElement>,
  FzfResultItem,
  AutocompleteRenderOptionState,
  AutocompleteItemRenderer | undefined,
  /** What to draw instead of the item, if it may be wider than its text */
  label?: React.ReactNode,
];

/**
 * Adapter to use a virtualized list as the autocomplete ListboxComponent to support
 * lists with thousands of elements without rendering all of them to the DOM.
 *
 * From the Autocomplete parent it receives a list of children (which must conform to the
 * ListboxAdapterChild type), and props to apply to the outer listbox element.
 */
export function VirtualListboxAdapter(
  props: React.HTMLAttributes<HTMLElement> & { ref?: React.Ref<HTMLDivElement> },
): React.JSX.Element {
  const { children, ref, ...other } = props;
  const { className, ...rest } = other;

  const options = children as ListboxAdapterChild[];
  const scrollRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: options.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => Constants.ROW_HEIGHT,
    paddingStart: Constants.LISTBOX_PADDING,
    paddingEnd: Constants.LISTBOX_PADDING,
    overscan: 3,
  });

  // The option the keyboard jumps to may not be rendered yet
  const highlightedIndex = options.findIndex(([, , state]) => state.highlighted);
  useEffect(() => {
    const isRendered = virtualizer
      .getVirtualItems()
      .some((virtualRow) => virtualRow.index === highlightedIndex);
    if (highlightedIndex >= 0 && !isRendered) {
      virtualizer.scrollToIndex(highlightedIndex);
    }
  }, [highlightedIndex, virtualizer]);

  const longestChild = useMemo(
    () =>
      options.reduce((prev, item) => {
        if (item[1].item.length > prev.length) {
          return item[1].item;
        }
        return prev;
      }, ""),
    [options],
  );

  const totalHeight =
    2 * Constants.LISTBOX_PADDING + Constants.ROW_HEIGHT * Math.min(options.length, 16);

  // The hidden div is a trick to cause the parent div to expand to the width of the longest child
  // in the list. Without this, the parent div would have a width of 0 because the virtualized list
  // places items using position absolute which means they do not impact the size of their parent.
  return (
    <div ref={ref} {...rest}>
      <div style={{ visibility: "hidden", height: 0 }}>{longestChild}</div>
      {options[0]?.[4] != undefined && (
        <div
          className={classes.item}
          style={{ visibility: "hidden", height: 0, minHeight: 0, paddingBlock: 0 }}
        >
          {options[0][4]}
        </div>
      )}
      <div
        ref={scrollRef}
        className={className}
        style={{
          position: "relative",
          height: totalHeight,
          width: "100%",
          padding: 0, // the virtualizer adds it
          overflowY: "auto",
        }}
      >
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const [optProps, item, opt, renderItem, label] = options[virtualRow.index]!;
            return (
              <div
                key={virtualRow.key}
                style={{
                  position: "absolute",
                  left: 0,
                  width: "100%",
                  height: virtualRow.size,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                <span
                  {...optProps}
                  data-highlighted={opt.selected}
                  data-testid="autocomplete-item"
                  className={cx(
                    classes.item,
                    opt.highlighted && classes.itemFocused,
                    opt.selected && classes.itemHighlighted,
                  )}
                >
                  {label ??
                    (renderItem ? (
                      renderItem(item.item, item.positions)
                    ) : (
                      <HighlightChars str={item.item} indices={item.positions} />
                    ))}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
