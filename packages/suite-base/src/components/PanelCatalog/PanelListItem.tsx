// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { fuzzyPositions, HighlightChars } from "@digitalis/suite-base/components/HighlightChars";
import Stack from "@digitalis/suite-base/components/Stack";
import { PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import {
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Tooltip,
  Typography,
} from "@digitalis/suite-base/ui";
import { fontWeight, iconSize } from "@digitalis/theme";
import { DragIcon, ExtensionIcon } from "@digitalis/theme/src/icons";

import classes from "./PanelListItem.module.css";
import { setPanelDragData } from "./panelDrag";

type Props = {
  panel: PanelInfo;
  searchQuery: string;
  checked?: boolean;
  highlighted?: boolean;
  onClick: () => void;
  onDragStart?: () => void;
  /** How many topics of the open data the panel can show */
  topicCount?: number;
};

export function PanelListItem(props: Props): React.JSX.Element {
  const {
    searchQuery,
    panel,
    onClick,
    onDragStart,
    checked = false,
    highlighted = false,
    topicCount,
  } = props;
  const { t } = useTranslation("addPanel");
  const scrollRef = useRef<HTMLDivElement>(null);
  // No hover, no room beside the list and no layout to drag into: the description goes under the
  // title instead
  const narrow = useNarrowWindow();
  // Dropping is handled by the panel layout, which reads the panel from the drag data.
  const handleDragStart = useCallback(
    (event: React.DragEvent) => {
      setPanelDragData(event.dataTransfer, { type: panel.type, config: panel.config });
      // Let the drag start before a surrounding menu closes and unmounts this item.
      setTimeout(() => onDragStart?.(), 0);
    },
    [onDragStart, panel.config, panel.type],
  );

  useEffect(() => {
    if (highlighted && scrollRef.current) {
      const highlightedItem = scrollRef.current.getBoundingClientRect();
      const scrollContainer = scrollRef.current.parentElement?.parentElement?.parentElement;
      if (scrollContainer) {
        const scrollContainerToTop = scrollContainer.getBoundingClientRect().top;

        const isInView =
          highlightedItem.top >= 0 &&
          highlightedItem.top >= scrollContainerToTop &&
          highlightedItem.top + 50 <= window.innerHeight;

        if (!isInView) {
          scrollRef.current.scrollIntoView();
        }
      }
    }
  }, [highlighted]);

  const Icon = panel.icon ?? ExtensionIcon;
  const targetString = panel.extensionNamespace
    ? `${panel.title} [${panel.extensionNamespace}]`
    : panel.title;

  const onClickWithStopPropagation = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation();
      onClick();
    },
    [onClick],
  );

  return (
    <Tooltip
      placement="right"
      enterDelay={250}
      title={
        narrow ? (
          ""
        ) : (
          <Stack paddingTop={0.25} style={{ width: 200 }}>
            {panel.thumbnail != undefined && <img src={panel.thumbnail} alt={panel.title} />}
            <Stack padding={1} gap={0.5}>
              <Typography variant="body2" style={{ fontWeight: fontWeight.strong }}>
                {panel.title}
              </Typography>
              <Typography variant="body2" style={{ opacity: 0.6 }}>
                {panel.description}
              </Typography>
            </Stack>
          </Stack>
        )
      }
    >
      <ListItem dense disablePadding>
        <ListItemButton
          selected={highlighted}
          className={classes.listItemButton}
          disabled={checked}
          ref={scrollRef}
          draggable={!narrow}
          onDragStart={handleDragStart}
          onClick={onClickWithStopPropagation}
        >
          <ListItemIcon className={classes.icon}>
            <Icon fontSize="small" />
          </ListItemIcon>
          <ListItemText secondary={narrow ? panel.description : undefined}>
            <span data-testid={`panel-menu-item ${panel.title}`}>
              <HighlightChars
                str={targetString}
                indices={fuzzyPositions(targetString, searchQuery)}
                highlightClassName={classes.highlight}
              />
            </span>
          </ListItemText>
          {topicCount != undefined && (
            <Typography variant="caption" color="text.secondary" className={classes.topicCount}>
              {t("topicCount", { count: topicCount })}
            </Typography>
          )}

          {!narrow && <DragIcon style={{ fontSize: iconSize.base }} className={classes.dragIcon} />}
        </ListItemButton>
      </ListItem>
    </Tooltip>
  );
}
