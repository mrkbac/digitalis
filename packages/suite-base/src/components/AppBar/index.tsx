// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { Suspense, lazy, useState } from "react";
import { useTranslation } from "react-i18next";

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import { isSafeUrl } from "@digitalis/suite-base/api/organization/client";
import { DigitalisLogo } from "@digitalis/suite-base/components/DigitalisLogo";
import DigitalisLogoText from "@digitalis/suite-base/components/DigitalisLogoText";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { selectPlayerPresence } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import Stack from "@digitalis/suite-base/components/Stack";
import {
  LayoutState,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useOrganization } from "@digitalis/suite-base/context/OrganizationContext";
import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import {
  WorkspaceContextStore,
  useWorkspaceStore,
} from "@digitalis/suite-base/context/Workspace/WorkspaceContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useAppConfigurationValue } from "@digitalis/suite-base/hooks";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { Avatar, IconButton, Tooltip } from "@digitalis/suite-base/ui";
import { iconSize, useTheme } from "@digitalis/theme";
import { AddPanelIcon, ExpandMoreIcon, SidebarIcon } from "@digitalis/theme/src/icons";

import { AddPanelMenu } from "./AddPanelMenu";
import { AppBarContainer } from "./AppBarContainer";
import { AppBarIconButton } from "./AppBarIconButton";
import { AppMenu } from "./AppMenu";
import { CommandCenter } from "./CommandCenter";
import { DataSource } from "./DataSource";
import { MonitorSetupButtons } from "./MonitorSetupButtons";
import { OneOffPanelMenu } from "./OneOffPanelMenu";
import { RecordVideoButton } from "./RecordVideoButton";
import { UpdateIndicator } from "./UpdateIndicator";
import { UserMenu, hasUserMenu } from "./UserMenu";
import classes from "./index.module.css";

// Off by default, so it costs nothing at startup
const PerformanceIndicator = lazy(async () => ({
  default: (await import("@digitalis/suite-base/components/PerformanceIndicator"))
    .PerformanceIndicator,
}));

const selectHasCurrentLayout = (state: LayoutState) => state.selectedLayout != undefined;
const selectLeftSidebarOpen = (store: WorkspaceContextStore) => store.sidebars.left.open;
const selectRightSidebarOpen = (store: WorkspaceContextStore) => store.sidebars.right.open;
const selectOpenScreen = (store: WorkspaceContextStore) => store.dialogs.dataSource.open;

export function AppBar(): React.JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation("appBar");
  // A narrow window shows one panel at a time: no arranging panels or windows there.
  const narrow = useNarrowWindow();
  const hasSource = useMessagePipeline(selectPlayerPresence) !== PlayerPresence.NOT_PRESENT;
  // The Open screen has no panels: the layout tools wait for the workspace.
  const openScreen = useWorkspaceStore(selectOpenScreen);

  const [isPerformanceShown = false] = useAppConfigurationValue<boolean>(
    AppSetting.ENABLE_MEMORY_USE_INDICATOR,
  );

  const hasCurrentLayout = useCurrentLayoutSelector(selectHasCurrentLayout);

  const leftSidebarOpen = useWorkspaceStore(selectLeftSidebarOpen);
  const rightSidebarOpen = useWorkspaceStore(selectRightSidebarOpen);

  const { sidebarActions } = useWorkspaceActions();

  const [appMenuEl, setAppMenuEl] = useState<undefined | HTMLElement>(undefined);
  const [userAnchorEl, setUserAnchorEl] = useState<undefined | HTMLElement>(undefined);
  const [panelAnchorEl, setPanelAnchorEl] = useState<undefined | HTMLElement>(undefined);

  const organization = useOrganization();
  const user = organization.status === "authenticated" ? organization.session.user : undefined;
  const { availableSources } = usePlayerSelection();
  const accountSources = availableSources.filter((source) => source.AccountMenuItems != undefined);
  const loadingAccount = organization.status === "loading" && accountSources.length === 0;
  const showUserMenu = accountSources.length > 0 || hasUserMenu(organization);

  const appMenuOpen = Boolean(appMenuEl);
  const userMenuOpen = Boolean(userAnchorEl);
  const panelMenuOpen = Boolean(panelAnchorEl);

  return (
    <>
      <AppBarContainer>
        <div className={classes.toolbar}>
          <div className={classes.start}>
            <div className={classes.startInner}>
              <IconButton
                className={cx(classes.logo, { "ui-selected": appMenuOpen })}
                color="inherit"
                id="app-menu-button"
                data-testid="AppMenuButton"
                title="Menu"
                aria-controls={appMenuOpen ? "app-menu" : undefined}
                aria-haspopup="true"
                aria-expanded={appMenuOpen ? "true" : undefined}
                data-tourid="app-menu-button"
                onClick={(event) => {
                  setAppMenuEl(event.currentTarget);
                }}
              >
                {/* Only on the Open screen: elsewhere the name would leave again once a source has loaded */}
                {openScreen && !hasSource ? (
                  <DigitalisLogoText
                    className={classes.logoText}
                    fontSize="inherit"
                    color="inherit"
                  />
                ) : (
                  <DigitalisLogo fontSize="inherit" color="inherit" />
                )}
                <ExpandMoreIcon
                  style={{ fontSize: iconSize.small }}
                  className={classes.dropDownIcon}
                  htmlColor={theme.palette.appBar.text}
                />
              </IconButton>
              <AppMenu
                open={appMenuOpen}
                anchorEl={appMenuEl}
                handleClose={() => {
                  setAppMenuEl(undefined);
                }}
              />
              {!narrow && !openScreen && (
                <>
                  <AppBarIconButton
                    className={cx({ "ui-selected": panelMenuOpen })}
                    color="inherit"
                    disabled={!hasCurrentLayout}
                    id="add-panel-button"
                    data-testid="AddPanelButton"
                    data-tourid="add-panel-button"
                    title={t("addPanel")}
                    aria-label="Add panel button"
                    aria-controls={panelMenuOpen ? "add-panel-menu" : undefined}
                    aria-haspopup="true"
                    aria-expanded={panelMenuOpen ? "true" : undefined}
                    onClick={(event) => {
                      setPanelAnchorEl(event.currentTarget);
                    }}
                  >
                    <AddPanelIcon />
                  </AppBarIconButton>
                  <OneOffPanelMenu disabled={!hasCurrentLayout} />
                  <MonitorSetupButtons disabled={!hasCurrentLayout} />
                  <RecordVideoButton disabled={!hasCurrentLayout || !hasSource} />
                </>
              )}
            </div>
          </div>

          <div className={classes.middle}>{narrow ? <DataSource /> : <CommandCenter />}</div>

          <div className={classes.end}>
            <div className={classes.endInner}>
              <UpdateIndicator />
              {isPerformanceShown && !openScreen && (
                <Suspense>
                  <PerformanceIndicator />
                </Suspense>
              )}
              <Stack direction="row" alignItems="center" data-tourid="sidebar-button-group">
                {!openScreen && (
                  <AppBarIconButton
                    className={cx({ "ui-selected": leftSidebarOpen })}
                    title={
                      <>
                        {leftSidebarOpen ? t("hideLeftSidebar") : t("showLeftSidebar")}{" "}
                        <kbd className={classes.keyEquivalent}>[</kbd>
                      </>
                    }
                    aria-label={leftSidebarOpen ? t("hideLeftSidebar") : t("showLeftSidebar")}
                    onClick={() => {
                      sidebarActions.left.setOpen(!leftSidebarOpen);
                    }}
                    data-tourid="left-sidebar-button"
                    data-testid="left-sidebar-button"
                  >
                    <SidebarIcon className={classes.flipped} />
                  </AppBarIconButton>
                )}
                <AppBarIconButton
                  className={cx({ "ui-selected": rightSidebarOpen })}
                  title={
                    <>
                      {rightSidebarOpen ? t("hideRightSidebar") : t("showRightSidebar")}{" "}
                      <kbd className={classes.keyEquivalent}>]</kbd>
                    </>
                  }
                  aria-label={rightSidebarOpen ? t("hideRightSidebar") : t("showRightSidebar")}
                  onClick={() => {
                    sidebarActions.right.setOpen(!rightSidebarOpen);
                  }}
                  data-tourid="right-sidebar-button"
                  data-testid="right-sidebar-button"
                >
                  <SidebarIcon />
                </AppBarIconButton>
              </Stack>
              {showUserMenu && (
                <Tooltip
                  classes={{ tooltip: classes.tooltip }}
                  // The button has its own aria-label; the tooltip (e.g. "Loading account…") describes it
                  describeChild
                  title={loadingAccount ? t("loadingAccount") : (user?.displayName ?? "Profile")}
                  arrow={false}
                >
                  <IconButton
                    className={cx(classes.iconButton, { "ui-selected": userMenuOpen })}
                    aria-label="User profile menu button"
                    aria-disabled={loadingAccount}
                    color="inherit"
                    id="user-button"
                    data-tourid="user-button"
                    aria-controls={userMenuOpen ? "user-menu" : undefined}
                    aria-haspopup="true"
                    aria-expanded={userMenuOpen ? "true" : undefined}
                    onClick={(event) => {
                      // Shown while the session loads only to hold its place; nothing to open yet
                      if (!loadingAccount) {
                        setUserAnchorEl(event.currentTarget);
                      }
                    }}
                    data-testid="user-button"
                  >
                    <Avatar
                      className={classes.avatar}
                      src={
                        user?.avatarUrl != undefined && isSafeUrl(user.avatarUrl)
                          ? user.avatarUrl
                          : undefined
                      }
                      alt={user?.displayName}
                    >
                      {user?.displayName.slice(0, 1).toUpperCase()}
                    </Avatar>
                  </IconButton>
                </Tooltip>
              )}
            </div>
          </div>
        </div>
      </AppBarContainer>
      <AddPanelMenu
        anchorEl={panelAnchorEl}
        open={panelMenuOpen}
        handleClose={() => {
          setPanelAnchorEl(undefined);
        }}
      />
      <UserMenu
        accountSources={accountSources}
        anchorEl={userAnchorEl}
        open={userMenuOpen && showUserMenu}
        handleClose={() => {
          setUserAnchorEl(undefined);
        }}
      />
    </>
  );
}
