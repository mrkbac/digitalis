// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { FzfResultItem } from "fzf";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { quoteTopicNameIfNeeded } from "@digitalis/message-path";
import { HighlightChars } from "@digitalis/suite-base/components/HighlightChars";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline/types";
import { DraggedMessagePath } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import { Topic } from "@digitalis/suite-base/players/types";
import { useMessagePathDrag } from "@digitalis/suite-base/services/messagePathDragging";
import { Badge, IconButton, Tooltip, Typography } from "@digitalis/suite-base/ui";
import { shortcutLabel } from "@digitalis/suite-base/util/keyboardShortcuts";
import { fontSize, iconSize } from "@digitalis/theme";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DragIcon,
  LayoutIcon,
  OpenInNewIcon,
} from "@digitalis/theme/src/icons";

import classes from "./TopicRow.module.css";
import { TopicStats } from "./TopicStats";
import { UnfoldButton } from "./UnfoldButton";
import { TOPIC_LIST_SHORTCUTS } from "./shortcuts";
import type { TopicFile } from "./topicFiles";
import { Unfolding } from "./unfoldTopics";
import { useTopicMessageNavigation } from "./useTopicMessageNavigation";

const selectSubscriptions = (ctx: MessagePipelineContext) => ctx.subscriptions;

export function TopicRow({
  topicResult,
  label,
  style,
  selected,
  isOnlySelected,
  isOneLine = false,
  onClick,
  onDoubleClick,
  onContextMenu,
  onOpenInPanelClick,
  files,
  onFilesClick,
  panelNames,
  unfolding,
  onToggleUnfolded,
}: {
  topicResult: FzfResultItem<Topic>;
  /** Shown instead of the full topic name; must be a suffix of it (tree mode). */
  label?: string;
  style: React.CSSProperties;
  selected: boolean;
  /** Shows the buttons that step through the topic's messages. */
  isOnlySelected: boolean;
  /** Puts the name, schema and numbers side by side. */
  isOneLine?: boolean;
  onClick: React.MouseEventHandler<HTMLDivElement>;
  onDoubleClick?: React.MouseEventHandler<HTMLDivElement>;
  onContextMenu: React.MouseEventHandler<HTMLDivElement>;
  /** Shows the "Open in" menu below the clicked button. */
  onOpenInPanelClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** The opened files that have this topic, when several do */
  files?: readonly TopicFile[];
  onFilesClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** The panels that read the topic */
  panelNames?: string;
  unfolding?: Unfolding;
  /** Shows or hides the topic's fields below it. */
  onToggleUnfolded?: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("topicList");

  const topic = topicResult.item;

  const subscriptions = useMessagePipeline(selectSubscriptions);

  const isTopicSubscribed = useMemo(
    () => subscriptions.some((sub) => sub.topic === topic.name),
    [subscriptions, topic.name],
  );

  const {
    handleNextMessage,
    handlePreviousMessage,
    isNavigating,
    canNavigateNext,
    canNavigatePrevious,
  } = useTopicMessageNavigation({
    topicName: topic.name,
    isTopicSubscribed,
    selected,
  });

  const isNavigationDisabled = useMemo(
    () => isNavigating || !selected || !isTopicSubscribed,
    [isNavigating, selected, isTopicSubscribed],
  );

  const isPreviousDisabled = useMemo(
    () => isNavigationDisabled || !canNavigatePrevious,
    [isNavigationDisabled, canNavigatePrevious],
  );
  const isNextDisabled = useMemo(
    () => isNavigationDisabled || !canNavigateNext,
    [isNavigationDisabled, canNavigateNext],
  );

  const shownFiles = files?.filter((file) => file.isShown).length ?? 0;

  const item: DraggedMessagePath = useMemo(
    () => ({
      path: quoteTopicNameIfNeeded(topic.name),
      rootSchemaName: topic.schemaName,
      isTopic: true,
      isLeaf: false,
      topicName: topic.name,
    }),
    [topic.name, topic.schemaName],
  );

  const { dragRef, isDragging, draggedItemCount } = useMessagePathDrag({
    item,
    selected,
  });

  const seekToNextMessage = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation();
      void handleNextMessage();
    },
    [handleNextMessage],
  );

  const seekToPreviousMessage = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation();
      void handlePreviousMessage();
    },
    [handlePreviousMessage],
  );

  const handleButtonMouseDown = useCallback((event: React.MouseEvent) => {
    event.stopPropagation();
  }, []);

  return (
    <div
      ref={dragRef}
      className={cx(
        classes.row,
        isDragging && classes.isDragging,
        selected && classes.selected,
        isOneLine && classes.oneLine,
      )}
      style={style}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      data-testid="topic-row"
    >
      {draggedItemCount > 1 && (
        <Badge color="primary" className={classes.countBadge} badgeContent={draggedItemCount} />
      )}
      <UnfoldButton unfolding={unfolding} label={topic.name} onToggle={onToggleUnfolded} />
      <div className={classes.names}>
        <Typography variant="body2" noWrap className={classes.textContent}>
          <TopicName
            name={label ?? topic.name}
            indices={topicResult.positions}
            offset={Array.from(topic.name).length - Array.from(label ?? topic.name).length}
          />
          {topic.aliasedFromName != undefined && (
            <Typography variant="caption" className={classes.aliasedTopicName}>
              from <TopicName name={topic.aliasedFromName} />
            </Typography>
          )}
        </Typography>
        <div className={classes.details}>
          {/* First, so that the row's buttons don't cover it */}
          {files && (
            <button
              type="button"
              className={cx(classes.files, shownFiles < files.length && classes.someFiles)}
              aria-haspopup="dialog"
              onClick={onFilesClick}
              onMouseDown={handleButtonMouseDown}
              onDoubleClick={handleButtonMouseDown}
            >
              {shownFiles < files.length
                ? t("fileCountShown", { shown: shownFiles, count: files.length })
                : t("fileCount", { count: files.length })}
            </button>
          )}
          {topic.schemaName != undefined && (
            <Typography
              variant="caption"
              noWrap
              className={classes.textContent}
              color="textSecondary"
            >
              <HighlightChars
                str={topic.schemaName}
                indices={topicResult.positions}
                offset={topic.name.length + 1}
              />
            </Typography>
          )}
          {panelNames != undefined && (
            <Tooltip title={t("readBy", { panels: panelNames })}>
              <span role="img" className={classes.readBy}>
                <LayoutIcon style={{ fontSize: fontSize.small }} />
              </span>
            </Tooltip>
          )}
        </div>
      </div>
      <div className={classes.end}>
        <div className={classes.actions}>
          {isOnlySelected && (
            <div className={classes.steps}>
              <Tooltip
                title={
                  isPreviousDisabled
                    ? ""
                    : `Previous message (${shortcutLabel(TOPIC_LIST_SHORTCUTS, "topicList.previousMessage")})`
                }
              >
                <span>
                  <IconButton
                    size="small"
                    aria-label="Previous message"
                    onClick={seekToPreviousMessage}
                    onMouseDown={handleButtonMouseDown}
                    onDoubleClick={handleButtonMouseDown}
                    disabled={isPreviousDisabled}
                    className={classes.navIconButton}
                  >
                    <ChevronLeftIcon style={{ fontSize: iconSize.base }} />
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip
                title={
                  isNextDisabled
                    ? ""
                    : `Next message (${shortcutLabel(TOPIC_LIST_SHORTCUTS, "topicList.nextMessage")})`
                }
              >
                <span>
                  <IconButton
                    size="small"
                    aria-label="Next message"
                    onClick={seekToNextMessage}
                    onMouseDown={handleButtonMouseDown}
                    onDoubleClick={handleButtonMouseDown}
                    disabled={isNextDisabled}
                    className={classes.navIconButton}
                  >
                    <ChevronRightIcon style={{ fontSize: iconSize.base }} />
                  </IconButton>
                </span>
              </Tooltip>
            </div>
          )}
          {onOpenInPanelClick && (
            <Tooltip title={t("openInPanelTooltip")}>
              <IconButton
                size="small"
                aria-label={t("openInPanel")}
                aria-haspopup="menu"
                onClick={onOpenInPanelClick}
                onMouseDown={handleButtonMouseDown}
                onDoubleClick={handleButtonMouseDown}
                className={classes.navIconButton}
              >
                <OpenInNewIcon style={{ fontSize: iconSize.base }} />
              </IconButton>
            </Tooltip>
          )}
          <div data-testid="TopicListDragHandle" className={classes.dragHandle}>
            <DragIcon style={{ fontSize: iconSize.base }} />
          </div>
        </div>
        <TopicStats topicName={topic.name} isOneLine={isOneLine} />
      </div>
    </div>
  );
}
