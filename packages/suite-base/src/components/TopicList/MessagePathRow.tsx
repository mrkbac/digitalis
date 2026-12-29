// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { FzfResultItem } from "fzf";
import { useMemo } from "react";

import { HighlightChars } from "@digitalis/suite-base/components/HighlightChars";
import { DraggedMessagePath } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import Stack from "@digitalis/suite-base/components/Stack";
import { useMessagePathDrag } from "@digitalis/suite-base/services/messagePathDragging";
import { Badge, Typography } from "@digitalis/suite-base/ui";
import { iconSize } from "@digitalis/theme";
import { DragIcon } from "@digitalis/theme/src/icons";

import classes from "./TopicRow.module.css";
import { UnfoldButton } from "./UnfoldButton";
import { FieldValue } from "./UnfoldedValues";
import { MessagePathSearchItem } from "./getMessagePathSearchItems";
import { Unfolding } from "./unfoldTopics";

export function MessagePathRow({
  messagePathResult,
  label,
  keys,
  unfolding,
  onToggleUnfolded,
  style,
  selected,
  onClick,
  onDoubleClick,
  onContextMenu,
}: {
  messagePathResult: FzfResultItem<MessagePathSearchItem>;
  /** With `keys`, for a field of an unfolded topic: its own name, beside its current value. */
  label?: string;
  keys?: readonly string[];
  unfolding?: Unfolding;
  onToggleUnfolded?: () => void;
  style: React.CSSProperties;
  selected: boolean;
  onClick: React.MouseEventHandler<HTMLDivElement>;
  onDoubleClick?: React.MouseEventHandler<HTMLDivElement>;
  onContextMenu: React.MouseEventHandler<HTMLDivElement>;
}): React.JSX.Element {
  const {
    fullPath,
    suffix: { pathSuffix, type, isLeaf },
    topic,
  } = messagePathResult.item;

  const item: DraggedMessagePath = useMemo(
    () => ({
      path: fullPath,
      rootSchemaName: topic.schemaName,
      isTopic: false,
      isLeaf,
      topicName: topic.name,
    }),
    [fullPath, isLeaf, topic.name, topic.schemaName],
  );

  const { dragRef, isDragging, draggedItemCount } = useMessagePathDrag({
    item,
    selected,
  });

  return (
    <div
      ref={dragRef}
      className={cx(
        classes.row,
        keys ? classes.unfoldedField : classes.fieldRow,
        isDragging && classes.isDragging,
        selected && classes.selected,
      )}
      style={style}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      data-testid={keys ? "field-row" : undefined}
    >
      {draggedItemCount > 1 && (
        <Badge color="primary" className={classes.countBadge} badgeContent={draggedItemCount} />
      )}
      {keys ? (
        <>
          <UnfoldButton unfolding={unfolding} label={label ?? ""} onToggle={onToggleUnfolded} />
          <Typography
            variant="body2"
            noWrap
            color="textSecondary"
            className={classes.fieldName}
            title={type}
          >
            {label}
          </Typography>
          <div className={classes.fieldValue}>
            <FieldValue topicName={topic.name} keys={keys} />
          </div>
        </>
      ) : (
        <Stack flex="auto" direction="row" gap={2} overflow="hidden">
          <Typography variant="body2" noWrap>
            <HighlightChars
              str={pathSuffix}
              indices={messagePathResult.positions}
              offset={messagePathResult.item.offset}
            />
          </Typography>
          <Typography variant="caption" noWrap color="textSecondary">
            {type}
          </Typography>
        </Stack>
      )}
      <div data-testid="TopicListDragHandle" className={classes.dragHandle}>
        <DragIcon style={{ fontSize: iconSize.base }} />
      </div>
    </div>
  );
}
