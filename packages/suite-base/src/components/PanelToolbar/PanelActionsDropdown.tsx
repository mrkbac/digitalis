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

import cx from "clsx";
import React, { MouseEvent, useCallback, useContext, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAgentStatus } from "@digitalis/suite-base/components/AgentChat/agentStatus";
import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { useContributeCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import PanelContext from "@digitalis/suite-base/components/PanelContext";
import { usePanelHoldToggle } from "@digitalis/suite-base/components/PanelHold/PanelHold";
import ChangePanelMenu from "@digitalis/suite-base/components/PanelToolbar/ChangePanelMenu";
import ToolbarIconButton from "@digitalis/suite-base/components/PanelToolbar/ToolbarIconButton";
import { PanelWindowContext } from "@digitalis/suite-base/components/PanelWindow";
import { useCurrentLayoutActions } from "@digitalis/suite-base/context/CurrentLayoutContext";
import PanelCatalogContext from "@digitalis/suite-base/context/PanelCatalogContext";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { Divider, ListItemIcon, ListItemText, MenuItem } from "@digitalis/suite-base/ui";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";
import { ChevronRightIcon, MoreIcon } from "@digitalis/theme/src/icons";

import classes from "./PanelActionsDropdown.module.css";
import { panelMenuItems, type PanelMenuItem } from "./panelMenuItems";

type Props = {
  isUnknownPanel: boolean;
  /** Puts Panel settings first in the menu: the narrow window's bottom bar has no room for a button */
  openSettings?: () => void;
};

function PanelActionsDropdownComponent({ isUnknownPanel, openSettings }: Props): React.JSX.Element {
  const [menuAnchorEl, setMenuAnchorEl] = useState<undefined | HTMLElement>(undefined);
  const [subMenuAnchorEl, setSubmenuAnchorEl] = useState<undefined | HTMLElement>(undefined);
  // The panel's own actions, read when the menu opens so their disabled states are current
  const [panelItems, setPanelItems] = useState<readonly PanelMenuItem[]>([]);
  const { t } = useTranslation("panelToolbar");
  const { t: tButtons } = useTranslation("panelButtons");

  const menuOpen = Boolean(menuAnchorEl);
  // The open submenu is the one anchored at its menu item.
  const changePanelOpen = subMenuAnchorEl?.id === "change-panel-button";

  const panelContext = useContext(PanelContext);
  const panelWindow = useContext(PanelWindowContext);
  // A narrow window shows one panel at a time: splitting, maximizing or popping it out has no room
  const narrow = useNarrowWindow();
  const canArrange = !isUnknownPanel && !narrow;
  const {
    getCurrentLayoutState: getCurrentLayout,
    closePanel,
    splitPanel,
    swapPanel,
  } = useCurrentLayoutActions();
  const panelCatalog = useContext(PanelCatalogContext);
  const handleMenuClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    setSubmenuAnchorEl(undefined);
    setPanelItems(panelContext ? panelMenuItems(panelContext.id) : []);
    setMenuAnchorEl(event.currentTarget);
  };

  const handleMenuClose = () => {
    setSubmenuAnchorEl(undefined);
    setMenuAnchorEl(undefined);
  };

  // Clicking or hovering opens the submenu. The menu stays open: the submenu is rendered inside it.
  const openSubmenu = (event: MouseEvent<HTMLElement>) => {
    setSubmenuAnchorEl(event.currentTarget);
  };

  // A mouse press on the submenu's item would take focus from the submenu's search field.
  const keepSubmenuFocus = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
  };

  const handleSubmenuClose = useCallback(() => {
    setSubmenuAnchorEl(undefined);
  }, []);

  const close = useCallback(() => {
    if (panelContext?.id != undefined) {
      closePanel({ id: panelContext.id });
    }
    handleMenuClose();
  }, [closePanel, panelContext?.id]);

  const split = useCallback(
    (id: string | undefined, direction: "row" | "column") => {
      if (id == undefined) {
        throw new Error("Trying to split unknown panel!");
      }

      const config = getCurrentLayout().selectedLayout?.data?.configById[id] ?? {};
      splitPanel({ id, direction, config });
      handleMenuClose();
    },
    [getCurrentLayout, splitPanel],
  );

  const enterFullscreen = useCallback(() => {
    panelContext?.enterFullscreen();
    handleMenuClose();
  }, [panelContext]);

  const holdToggle = usePanelHoldToggle();

  const type = panelContext?.type;
  const askAgent = () => {
    // The workspace opens the agent; the id lets it find the panel. The user finishes it.
    if (panelContext) {
      const custom = panelContext.config[PANEL_TITLE_CONFIG_KEY];
      const title = typeof custom === "string" && custom !== "" ? custom : panelContext.title;
      useAgentStatus.setState({ draft: `About the panel "${title}" (${panelContext.id}): ` });
    }
  };

  // The menu's actions, in the command palette while this is the current panel
  useContributeCommands(
    () => {
      const id = panelContext?.id;
      if (id == undefined || type == undefined) {
        return [];
      }
      const isInWindow = panelWindow?.isOpen === true;
      const command = (key: string, title: string, run: () => void) => ({
        id: `panel.action.${key}`,
        title,
        run,
      });
      return [
        ...panelMenuItems(id)
          .filter((item) => item.disabled !== true)
          .map(({ button, onClick }) => ({
            // The id its toolbar button has too, so the action is listed once
            id: `panel.button.${button.id}`,
            title: tButtons(`${button.id}.title`),
            run: onClick,
          })),
        {
          id: "panel.action.change",
          title: `${t("changePanel")}…`,
          keywords: ["swap", "replace", "type"],
          children: () =>
            (panelCatalog?.getPanels() ?? [])
              .filter((info) => info.type !== type)
              .map((info) => ({
                id: `panel.action.change.${info.type}`,
                title: info.title,
                detail: info.description,
                run: () => {
                  swapPanel({ originalId: id, type: info.type, config: info.config ?? {} });
                },
              })),
        },
        ...(holdToggle
          ? [
              {
                ...command("hold", holdToggle.title, holdToggle.toggle),
                keywords: ["hold", "freeze", "compare"],
              },
            ]
          : []),
        command("ask-agent", t("askAgent"), askAgent),
        ...(canArrange
          ? [
              command("split-right", t("splitRight"), () => {
                split(id, "row");
              }),
              command("split-down", t("splitDown"), () => {
                split(id, "column");
              }),
            ]
          : []),
        ...(canArrange && panelContext?.isFullscreen !== true && !isInWindow
          ? [command("fullscreen", t("fullscreen"), enterFullscreen)]
          : []),
        ...(isInWindow
          ? [command("return", t("returnToWorkspace"), panelWindow.close)]
          : canArrange && panelWindow
            ? [
                command("popout", t("openPopout"), () => {
                  panelWindow.open("popout");
                }),
                ...(panelWindow.supportsPiP
                  ? [
                      command("pip", t("openPictureInPicture"), () => {
                        panelWindow.open("pip");
                      }),
                    ]
                  : []),
              ]
            : []),
        command("remove", t("removePanel"), close),
      ];
    },
    { panelId: panelContext?.id },
  );

  if (type == undefined) {
    return <></>;
  }

  return (
    <div>
      <ToolbarIconButton
        id="panel-menu-button"
        aria-controls={menuOpen ? "panel-menu" : undefined}
        aria-haspopup="true"
        aria-expanded={menuOpen ? "true" : undefined}
        onClick={handleMenuClick}
        data-testid="panel-menu"
        title={t("more")}
      >
        <MoreIcon />
      </ToolbarIconButton>
      <Menu
        id="panel-menu"
        anchorEl={menuAnchorEl}
        open={menuOpen}
        onClose={handleMenuClose}
        // From the bottom bar it opens upward, so the bar stays visible and nothing is pushed off screen
        anchorOrigin={
          openSettings
            ? { vertical: "top", horizontal: "right" }
            : { vertical: "bottom", horizontal: "left" }
        }
        transformOrigin={openSettings ? { vertical: "bottom", horizontal: "right" } : undefined}
        slotProps={{
          list: {
            "aria-labelledby": "panel-menu-button",
            dense: true,
          },
        }}
      >
        {openSettings && (
          <MenuItem
            onClick={() => {
              handleMenuClose();
              openSettings();
            }}
            onMouseEnter={handleSubmenuClose}
            className={classes.menuItem}
          >
            {t("panelSettings")}
          </MenuItem>
        )}
        {panelItems.map(({ button, disabled, onClick }) => {
          const Icon = button.icon;
          return (
            <MenuItem
              key={button.id}
              disabled={disabled}
              onClick={() => {
                handleMenuClose();
                onClick();
              }}
              onMouseEnter={handleSubmenuClose}
              className={classes.menuItem}
            >
              <ListItemIcon>
                <Icon fontSize="small" />
              </ListItemIcon>
              <ListItemText disableTypography>{tButtons(`${button.id}.title`)}</ListItemText>
            </MenuItem>
          );
        })}
        {panelItems.length > 0 && <Divider variant="middle" />}
        {holdToggle && (
          <MenuItem
            onClick={(event) => {
              event.stopPropagation();
              holdToggle.toggle();
              handleMenuClose();
            }}
            onMouseEnter={handleSubmenuClose}
            className={classes.menuItem}
            data-testid="panel-menu-hold"
          >
            {holdToggle.title}
          </MenuItem>
        )}
        <MenuItem
          className={classes.menuItem}
          selected={changePanelOpen}
          id="change-panel-button"
          aria-controls={changePanelOpen ? "change-panel-menu" : undefined}
          aria-haspopup="true"
          aria-expanded={changePanelOpen ? "true" : undefined}
          onClick={openSubmenu}
          onMouseDown={keepSubmenuFocus}
          // A narrow window has no room beside the menu: the submenu covers it, so only a click opens it
          onMouseEnter={narrow ? undefined : openSubmenu}
        >
          {t("changePanel")}
          <ChevronRightIcon className={classes.icon} fontSize="small" />
        </MenuItem>
        <ChangePanelMenu
          anchorEl={changePanelOpen ? subMenuAnchorEl : undefined}
          onClose={handleSubmenuClose}
        />
        <MenuItem
          onClick={(event) => {
            event.stopPropagation();
            askAgent();
            handleMenuClose();
          }}
          onMouseEnter={handleSubmenuClose}
          className={classes.menuItem}
        >
          {t("askAgent")}
        </MenuItem>
        {/* Only between items: a narrow window has none of the arranging ones */}
        {(canArrange || panelWindow?.isOpen === true) && <Divider variant="middle" />}
        {canArrange && (
          <MenuItem
            onClick={(event) => {
              event.stopPropagation();
              split(panelContext?.id, "row");
            }}
            onMouseEnter={handleSubmenuClose}
            className={classes.menuItem}
          >
            {t("splitRight")}
          </MenuItem>
        )}
        {canArrange && (
          <MenuItem
            onClick={(event) => {
              event.stopPropagation();
              split(panelContext?.id, "column");
            }}
            onMouseEnter={handleSubmenuClose}
            className={classes.menuItem}
          >
            {t("splitDown")}
          </MenuItem>
        )}
        {canArrange && panelContext?.isFullscreen !== true && panelWindow?.isOpen !== true && (
          <MenuItem
            onClick={(event) => {
              event.stopPropagation();
              enterFullscreen();
            }}
            onMouseEnter={handleSubmenuClose}
            className={classes.menuItem}
            data-testid="panel-menu-fullscreen"
          >
            {t("fullscreen")}
          </MenuItem>
        )}
        {panelWindow?.isOpen === true && (
          <MenuItem
            onClick={(event) => {
              event.stopPropagation();
              handleMenuClose();
              panelWindow.close();
            }}
            onMouseEnter={handleSubmenuClose}
            className={classes.menuItem}
          >
            {t("returnToWorkspace")}
          </MenuItem>
        )}
        {canArrange && panelWindow?.isOpen === false && (
          <MenuItem
            onClick={(event) => {
              event.stopPropagation();
              panelWindow.open("popout");
              handleMenuClose();
            }}
            onMouseEnter={handleSubmenuClose}
            className={classes.menuItem}
          >
            {t("openPopout")}
          </MenuItem>
        )}
        {canArrange && panelWindow?.isOpen === false && panelWindow.supportsPiP && (
          <MenuItem
            onClick={(event) => {
              event.stopPropagation();
              panelWindow.open("pip");
              handleMenuClose();
            }}
            onMouseEnter={handleSubmenuClose}
            className={classes.menuItem}
          >
            {t("openPictureInPicture")}
          </MenuItem>
        )}
        <Divider variant="middle" />
        <MenuItem
          onClick={(event) => {
            event.stopPropagation();
            close();
          }}
          onMouseEnter={handleSubmenuClose}
          className={cx(classes.menuItem, classes.error)}
          data-testid="panel-menu-remove"
        >
          {t("removePanel")}
        </MenuItem>
      </Menu>
    </div>
  );
}

export const PanelActionsDropdown = React.memo(PanelActionsDropdownComponent);
