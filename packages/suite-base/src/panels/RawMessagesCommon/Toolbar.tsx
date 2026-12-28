// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Checkbox, FormControlLabel, MenuItem, Select, SelectChangeEvent } from "@mui/material";
import React from "react";

import MessagePathInput from "@digitalis/suite-base/components/MessagePathSyntax/MessagePathInput";
import { PanelIconButton } from "@digitalis/suite-base/components/PanelButton";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import { useStylesToolbar } from "@digitalis/suite-base/panels/RawMessagesCommon/index.style";
import {
  PropsToolbar,
  RawMessagesVirtualPanelConfig,
} from "@digitalis/suite-base/panels/RawMessagesCommon/types";

import { RAW_MESSAGES_BUTTONS } from "./buttons";
import { PREV_MSG_METHOD, CUSTOM_METHOD } from "./constants";

function ToolbarComponent(props: PropsToolbar): React.JSX.Element {
  const {
    canExpandAll,
    diffEnabled,
    diffMethod,
    diffTopicPath,
    onDiffTopicPathChange,
    onToggleDiff,
    onToggleExpandAll,
    onTopicPathChange,
    saveConfig,
    showFullMessageForDiff,
    topicPath,
    searchOpen,
    onToggleSearch,
  } = props;

  const { classes } = useStylesToolbar();
  return (
    <>
      <PanelToolbar
        className={classes.toolbar}
        additionalIcons={
          <>
            <PanelIconButton
              button={
                canExpandAll ? RAW_MESSAGES_BUTTONS.expandAll : RAW_MESSAGES_BUTTONS.collapseAll
              }
              onClick={onToggleExpandAll}
              data-testid="expand-all"
            />
            <PanelIconButton
              button={RAW_MESSAGES_BUTTONS.diff}
              aria-pressed={diffEnabled}
              color={diffEnabled ? "primary" : "default"}
              onClick={onToggleDiff}
            />
            <PanelIconButton
              button={RAW_MESSAGES_BUTTONS.search}
              aria-pressed={searchOpen}
              color={searchOpen ? "primary" : "default"}
              onClick={onToggleSearch}
            />
          </>
        }
      >
        <MessagePathInput
          index={0}
          supportsMathModifiers
          path={topicPath}
          onChange={onTopicPathChange}
        />
      </PanelToolbar>
      {diffEnabled && (
        <div className={classes.diffOptions}>
          <Select
            variant="filled"
            size="small"
            title="Diff method"
            value={diffMethod}
            MenuProps={{ slotProps: { list: { dense: true } } }}
            onChange={(event: SelectChangeEvent) => {
              saveConfig({
                diffMethod: event.target.value as RawMessagesVirtualPanelConfig["diffMethod"],
              });
            }}
          >
            <MenuItem value={PREV_MSG_METHOD}>{PREV_MSG_METHOD}</MenuItem>
            <MenuItem value={CUSTOM_METHOD}>custom</MenuItem>
          </Select>
          {diffMethod === CUSTOM_METHOD && (
            <MessagePathInput
              index={1}
              supportsMathModifiers
              path={diffTopicPath}
              onChange={onDiffTopicPathChange}
            />
          )}
          <FormControlLabel
            className={classes.fullMessage}
            disableTypography
            checked={showFullMessageForDiff}
            control={
              <Checkbox
                size="small"
                onChange={() => {
                  saveConfig({ showFullMessageForDiff: !showFullMessageForDiff });
                }}
              />
            }
            label="Show full message"
          />
        </div>
      )}
    </>
  );
}

export const Toolbar = React.memo(ToolbarComponent);
