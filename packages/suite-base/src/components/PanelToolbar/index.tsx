// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { Typography } from "@mui/material";
import React, { useContext, useMemo } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { CompareCopyContext } from "@digitalis/suite-base/components/Compare/ComparedPanel";
import { OneOffPanelContext } from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import PanelContext from "@digitalis/suite-base/components/PanelContext";
import {
  GRIP_CLASS,
  ICON_CLASS,
  useStyles,
} from "@digitalis/suite-base/components/PanelToolbar/PanelToolbar.style";
import ToolbarIconButton from "@digitalis/suite-base/components/PanelToolbar/ToolbarIconButton";
import { NarrowToolbarSlotContext } from "@digitalis/suite-base/components/PanelToolbar/constants";
import { PanelToolbarProps } from "@digitalis/suite-base/components/PanelToolbar/types";
import { PanelWindowContext } from "@digitalis/suite-base/components/PanelWindow";
import PanelCatalogContext from "@digitalis/suite-base/context/PanelCatalogContext";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { useDefaultPanelTitle } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";
import {
  DragIcon,
  ExtensionIcon,
  FullscreenExitIcon,
  FullscreenIcon,
} from "@digitalis/theme/src/icons";

import { PanelTitle } from "./PanelTitle";
import { PanelToolbarControls } from "./PanelToolbarControls";

// Panel toolbar should be added to any panel that's part of the
// panel layout.  It adds a drag handle, remove/replace controls
// and has a place to add custom controls via it's children property
export default React.memo<PanelToolbarProps>(function PanelToolbar({
  additionalIcons,
  children,
  className,
  isUnknownPanel = false,
  hasName = true,
}: PanelToolbarProps) {
  const { classes, cx } = useStyles();
  const { t } = useTranslation("panelToolbar");
  const panelContext = useContext(PanelContext);
  const {
    isFullscreen,
    exitFullscreen,
    enterFullscreen,
    config: { [PANEL_TITLE_CONFIG_KEY]: customTitle } = {},
  } = panelContext ?? {};
  const panelWindow = useContext(PanelWindowContext);
  const oneOff = useContext(OneOffPanelContext);
  // A one-off panel, or the one panel of a narrow window, has no room to grow into: no fullscreen
  const narrow = useNarrowWindow();
  const fixedSize = panelWindow?.isOpen === true || oneOff != undefined || narrow;
  // A narrow window shows one panel at a time, and a one-off panel is outside the layout: nowhere
  // to drag them to
  const canDrag =
    !isUnknownPanel &&
    panelWindow?.isOpen !== true &&
    !narrow &&
    panelContext?.connectToolbarDragHandle != undefined;
  // The extra copies of a panel showing every compared recording keep their toolbar's space only
  const { secondary } = useContext(CompareCopyContext);

  const additionalIconsWithHelp = useMemo(() => {
    return (
      <>
        {additionalIcons}
        {fixedSize ? undefined : isFullscreen === true ? (
          <ToolbarIconButton
            value="exit-fullscreen"
            title="Exit fullscreen"
            onClick={exitFullscreen}
          >
            <FullscreenExitIcon />
          </ToolbarIconButton>
        ) : (
          <ToolbarIconButton value="fullscreen" title="fullscreen" onClick={enterFullscreen}>
            <FullscreenIcon />
          </ToolbarIconButton>
        )}
      </>
    );
  }, [additionalIcons, isFullscreen, exitFullscreen, enterFullscreen, fixedSize]);

  // If we have children then we limit the drag area to the controls. Otherwise the entire
  // toolbar is draggable.
  const rootDragRef =
    !canDrag || children != undefined ? undefined : panelContext.connectToolbarDragHandle;

  const controlsDragRef =
    !canDrag || children == undefined ? undefined : panelContext.connectToolbarDragHandle;

  const [defaultPanelTitle] = useDefaultPanelTitle();
  const customPanelTitle =
    customTitle != undefined && typeof customTitle === "string" && customTitle.length > 0
      ? customTitle
      : defaultPanelTitle;

  const Icon =
    useContext(PanelCatalogContext)?.getPanelByType(panelContext?.type ?? "")?.icon ??
    ExtensionIcon;
  const title = customPanelTitle ?? panelContext?.title;
  const bar = useContext(NarrowToolbarSlotContext);
  if (bar) {
    // The bottom bar names the panel and holds its controls: only the panel's own controls stay.
    return (
      <>
        {(children != undefined || additionalIcons != undefined) && (
          <header
            className={cx(classes.root, className)}
            style={{ visibility: secondary ? "hidden" : undefined }}
          >
            {children != undefined && <div className={classes.content}>{children}</div>}
            {additionalIcons}
          </header>
        )}
        {bar.slot != undefined &&
          panelContext?.id === bar.shownId &&
          createPortal(<PanelToolbarControls isUnknownPanel={isUnknownPanel} />, bar.slot)}
      </>
    );
  }
  const grip = (hasName || canDrag) && (
    // Every panel gets a visible grip, even when its toolbar is full of controls.
    <span
      className={cx(classes.grip, { [classes.draggable]: canDrag })}
      ref={canDrag ? panelContext.connectToolbarDragHandle : undefined}
      title={canDrag ? t("dragToMovePanel") : undefined}
      data-testid={canDrag ? "panel-drag-grip" : undefined}
    >
      {hasName && <Icon className={ICON_CLASS} fontSize="inherit" />}
      {canDrag && <DragIcon className={GRIP_CLASS} fontSize="inherit" />}
    </span>
  );
  return (
    <header
      className={cx(classes.root, { [classes.floating]: children == undefined }, className)}
      data-testid="mosaic-drag-handle"
      ref={rootDragRef}
      style={{
        cursor: rootDragRef != undefined ? "grab" : "auto",
        visibility: secondary ? "hidden" : undefined,
      }}
    >
      {hasName ? (
        <div className={cx(classes.name, { [classes.iconOnly]: children != undefined || !title })}>
          {grip}
          {children == undefined && title && (
            <Typography noWrap variant="body2" color="inherit" className={classes.title}>
              <PanelTitle title={title} />
            </Typography>
          )}
        </div>
      ) : (
        grip
      )}
      {children != undefined ? (
        // Custom toolbar content shrinks (and clips) instead of pushing the grip out of the panel.
        <div className={classes.content}>{children}</div>
      ) : (
        <div className={classes.spacer} />
      )}
      <PanelToolbarControls
        additionalIcons={additionalIconsWithHelp}
        isUnknownPanel={isUnknownPanel}
        ref={controlsDragRef}
      />
    </header>
  );
});
