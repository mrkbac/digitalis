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
import { makeStyles } from "tss-react/mui";

import { parseMessagePath, MessagePath } from "@digitalis/message-path";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import MessagePathInput from "@digitalis/suite-base/components/MessagePathSyntax/MessagePathInput";
import { useMessageDataItem } from "@digitalis/suite-base/components/MessagePathSyntax/useMessageDataItem";
import Panel from "@digitalis/suite-base/components/Panel";
import { usePanelContext } from "@digitalis/suite-base/components/PanelContext";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import Stack from "@digitalis/suite-base/components/Stack";
import { SaveConfig } from "@digitalis/suite-base/types/panels";
import { customTypography } from "@digitalis/theme";

import Table from "./Table";

export type TableConfig = { topicPath: string };
type Props = { config: TableConfig; saveConfig: SaveConfig<TableConfig> };

const useStyles = makeStyles()(() => ({
  toolbar: {
    paddingBlock: 0,
  },
  monospace: {
    fontFamily: customTypography.fontMonospace,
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
      {toolbar}
      {topicPath.length === 0 && <EmptyState>No topic selected</EmptyState>}
      {topicPath.length !== 0 && cachedMessages.length === 0 && (
        <EmptyState>Waiting for next message…</EmptyState>
      )}
      {topicPath.length !== 0 && firstCachedMessage && (
        <Stack overflow="auto" className={classes.monospace}>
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
