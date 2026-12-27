// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2020-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import React, { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { parseMessagePath, MessagePath } from "@digitalis/message-path";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import MessagePathInput from "@digitalis/suite-base/components/MessagePathSyntax/MessagePathInput";
import { useMessageDataItem } from "@digitalis/suite-base/components/MessagePathSyntax/useMessageDataItem";
import Panel from "@digitalis/suite-base/components/Panel";
import { usePanelContext } from "@digitalis/suite-base/components/PanelContext";
import {
  PanelContextMenu,
  type PanelContextMenuItem,
} from "@digitalis/suite-base/components/PanelContextMenu";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import Stack from "@digitalis/suite-base/components/Stack";
import { usePanelStepTopic } from "@digitalis/suite-base/hooks/usePanelStepTopic";
import { copyText } from "@digitalis/suite-base/panels/Watch/format";
import { SaveConfig } from "@digitalis/suite-base/types/panels";
import clipboard from "@digitalis/suite-base/util/clipboard";
import type { ContextPress } from "@digitalis/suite-base/util/listenForContextPress";
import { customTypography } from "@digitalis/theme";

import Table from "./Table";
import { pressedCell } from "./pressedCell";

export type TableConfig = { topicPath: string };
type Props = { config: TableConfig; saveConfig: SaveConfig<TableConfig> };

const useStyles = makeStyles()(() => ({
  toolbar: {
    paddingBlock: 0,
  },
  content: {
    fontFamily: customTypography.fontMonospace,

    // A long press opens the menu, which copies; iOS would select text as well
    "@media (pointer: coarse)": {
      WebkitTouchCallout: "none",
      userSelect: "none",
    },
  },
}));

function TablePanel({ config, saveConfig }: Props) {
  const { topicPath } = config;
  const { classes } = useStyles();
  const onTopicPathChange = React.useCallback(
    (newTopicPath: string) => {
      saveConfig({ topicPath: newTopicPath });
    },
    [saveConfig],
  );

  const topicRosPath: MessagePath | undefined = React.useMemo(
    () => parseMessagePath(topicPath),
    [topicPath],
  );
  usePanelStepTopic(topicRosPath?.topicName);
  // The latest match, with other topics' fields used as modifier arguments paired in
  const cachedMessages =
    useMessageDataItem(topicRosPath ? topicPath : "").at(-1)?.queriedData ?? [];
  const firstCachedMessage = cachedMessages[0];

  const { setMessagePathDropConfig } = usePanelContext();

  useEffect(() => {
    setMessagePathDropConfig({
      getDropStatus(paths) {
        if (paths.length !== 1) {
          return { canDrop: false };
        }
        return { canDrop: true, effect: "replace" };
      },
      handleDrop(paths) {
        const path = paths[0];
        if (path) {
          saveConfig({ topicPath: path.path });
        }
      },
    });
  }, [setMessagePathDropConfig, saveConfig]);

  const { t } = useTranslation("panelContextMenu");
  const getContextMenuItems = React.useCallback(
    ({ target }: ContextPress): PanelContextMenuItem[] => {
      const cell = pressedCell(target);
      if (!cell) {
        return [];
      }
      // The values of this moment: playback goes on under the open menu
      const copyItem = (label: string, value: unknown): PanelContextMenuItem => ({
        type: "item",
        label,
        onclick: () => {
          clipboard.copy(copyText(value)).catch((err: unknown) => {
            console.error(err);
          });
        },
      });
      return [
        ...(cell.isExpander ? [] : [copyItem(t("copyCell"), cell.value)]),
        copyItem(t("copyRow"), cell.row),
      ];
    },
    [t],
  );

  // The panel renders on every message; the toolbar is the same element until the path changes.
  const toolbar = React.useMemo(
    () => (
      <PanelToolbar className={classes.toolbar}>
        <MessagePathInput
          index={0}
          supportsMathModifiers
          path={topicPath}
          onChange={onTopicPathChange}
        />
      </PanelToolbar>
    ),
    [classes.toolbar, onTopicPathChange, topicPath],
  );

  return (
    <Stack flex="auto" overflow="hidden" position="relative">
      <PanelContextMenu getItems={getContextMenuItems} />
      {toolbar}
      {topicPath.length === 0 && <EmptyState>No topic selected</EmptyState>}
      {topicPath.length !== 0 && cachedMessages.length === 0 && (
        <EmptyState>Waiting for next message…</EmptyState>
      )}
      {topicPath.length !== 0 && firstCachedMessage && (
        <Stack overflow="auto" className={classes.content}>
          <Table value={firstCachedMessage.value} accessorPath="" />
        </Stack>
      )}
    </Stack>
  );
}

TablePanel.panelType = "Table";
TablePanel.defaultConfig = {
  topicPath: "",
};

export default Panel(TablePanel);
