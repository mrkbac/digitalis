// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import AddToQueueIcon from "@mui/icons-material/AddToQueue";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import ViewSidebarIcon from "@mui/icons-material/ViewSidebar";
import ViewSidebarOutlinedIcon from "@mui/icons-material/ViewSidebarOutlined";
import { Avatar, IconButton, Tooltip } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import { isSafeUrl } from "@digitalis/suite-base/api/organization/client";
import { LichtblickLogo } from "@digitalis/suite-base/components/LichtblickLogo";
import LichtblickLogoText from "@digitalis/suite-base/components/LichtblickLogoText";
import { MemoryUseIndicator } from "@digitalis/suite-base/components/MemoryUseIndicator";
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
import { parseColor } from "@digitalis/suite-base/util/parseColor";
import { customTypography } from "@digitalis/theme";

import { AddPanelMenu } from "./AddPanelMenu";
import { AppBarContainer } from "./AppBarContainer";
import { AppBarIconButton } from "./AppBarIconButton";
import { AppMenu } from "./AppMenu";
import { DataSource } from "./DataSource";
import { MonitorSetupButtons } from "./MonitorSetupButtons";
import { OneOffPanelMenu } from "./OneOffPanelMenu";
import { RecordVideoButton } from "./RecordVideoButton";
import { UpdateIndicator } from "./UpdateIndicator";
import { UserMenu, hasUserMenu } from "./UserMenu";

const useStyles = makeStyles<void, "avatar">()((theme, _params, classes) => {
  const NOT_DRAGGABLE_STYLE: Record<string, string> = { WebkitAppRegion: "no-drag" };
  return {
    toolbar: {
      display: "grid",
      width: "100%",
      // Fixed to the bar: a child taller than the bar then overflows evenly instead of growing the
      // toolbar downward and pushing every control below center
      height: "100%",
      gridTemplateAreas: `"start middle end"`,
      gridTemplateColumns: "1fr auto 1fr",
      alignItems: "center",
    },
    logo: {
      padding: theme.spacing(0.25, 0.25),
      margin: theme.spacing(0.5),
      fontSize: "2rem",
      color: theme.palette.appBar.text,
      borderRadius: 8,

      "svg:not(.MuiSvgIcon-root)": {
        fontSize: "1em",
      },
      "&:hover": {
        backgroundColor: parseColor(theme.palette.appBar.text).alpha(0.08).toRgbString(),
      },
      "&.Mui-selected": {
        backgroundColor: theme.palette.appBar.primary,
        color: theme.palette.appBar.text,
      },
      "&.Mui-disabled": {
        color: "currentColor",
        opacity: theme.palette.action.disabledOpacity,
      },
    },
    logoText: {
      // The mark is as large as in the logo without the name
      width: "4em",
    },
    flipped: {
      transform: "scaleX(-1)",
    },
    dropDownIcon: {
      fontSize: "12px !important",
    },
    start: {
      gridArea: "start",
      display: "flex",
      flex: 1,
      alignItems: "center",
    },
    startInner: {
      display: "flex",
      alignItems: "center",
      ...NOT_DRAGGABLE_STYLE, // keep buttons clickable in the draggable title bar
    },
    middle: {
      gridArea: "middle",
      justifySelf: "center",
      overflow: "hidden",
      maxWidth: "100%",
      ...NOT_DRAGGABLE_STYLE, // keep buttons clickable in the draggable title bar
    },
    end: {
      gridArea: "end",
      flex: 1,
      display: "flex",
      justifyContent: "flex-end",
    },
    endInner: {
      display: "flex",
      alignItems: "center",
      ...NOT_DRAGGABLE_STYLE, // keep buttons clickable in the draggable title bar
    },
    keyEquivalent: {
      fontFamily: customTypography.fontMonospace,
      background: parseColor(theme.palette.appBar.text).darken(0.45).toHex(),
      padding: theme.spacing(0, 0.5),
      aspectRatio: 1,
      borderRadius: theme.shape.borderRadius,
      marginLeft: theme.spacing(1),
    },
    tooltip: {
      marginTop: `${theme.spacing(0.5)} !important`,
    },
    avatar: {
      color: theme.palette.appBar.text,
      backgroundColor: parseColor(theme.palette.appBar.main).lighten().toHex(),
      height: theme.spacing(3.5),
      width: theme.spacing(3.5),
    },
    iconButton: {
      padding: theme.spacing(0.5),
      margin: theme.spacing(0.5),
      borderRadius: 8,

      "&:hover": {
        backgroundColor: parseColor(theme.palette.appBar.text).alpha(0.08).toRgbString(),

        [`.${classes.avatar}`]: {
          backgroundColor: parseColor(theme.palette.appBar.main).lighten(0.2).toHex(),
        },
      },
      "&.Mui-selected": {
        backgroundColor: theme.palette.appBar.primary,

        [`.${classes.avatar}`]: {
          backgroundColor: parseColor(theme.palette.appBar.main).alpha(0.3).toRgbString(),
        },
      },
    },
  };
});

const selectHasCurrentLayout = (state: LayoutState) => state.selectedLayout != undefined;
const selectLeftSidebarOpen = (store: WorkspaceContextStore) => store.sidebars.left.open;
const selectRightSidebarOpen = (store: WorkspaceContextStore) => store.sidebars.right.open;
const selectOpenScreen = (store: WorkspaceContextStore) => store.dialogs.dataSource.open;

export function AppBar(): React.JSX.Element {
  const { classes, cx, theme } = useStyles();
  const { t } = useTranslation("appBar");
  // A narrow window shows one panel at a time: no arranging panels or windows there.
  const narrow = useNarrowWindow();
  const hasSource = useMessagePipeline(selectPlayerPresence) !== PlayerPresence.NOT_PRESENT;
  // One logo in a narrow bar: the menu button carries the name until a source needs the room.
  const mergeLogos = narrow && !hasSource;
  // The Open screen has no panels: the layout tools wait for the workspace.
  const openScreen = useWorkspaceStore(selectOpenScreen);

  const [enableMemoryUseIndicator = false] = useAppConfigurationValue<boolean>(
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
                className={cx(classes.logo, { "Mui-selected": appMenuOpen })}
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
                {mergeLogos ? (
                  <LichtblickLogoText
                    className={classes.logoText}
                    fontSize="inherit"
                    color="inherit"
                  />
                ) : (
                  <LichtblickLogo fontSize="inherit" color="inherit" />
                )}
                <ExpandMoreIcon
                  style={{ fontSize: 12 }}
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
                    className={cx({ "Mui-selected": panelMenuOpen })}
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
                    <AddToQueueIcon />
                  </AppBarIconButton>
                  <OneOffPanelMenu disabled={!hasCurrentLayout} />
                  <MonitorSetupButtons disabled={!hasCurrentLayout} />
                  <RecordVideoButton disabled={!hasCurrentLayout || !hasSource} />
                </>
              )}
            </div>
          </div>

          <div className={classes.middle}>{!mergeLogos && <DataSource />}</div>

          <div className={classes.end}>
            <div className={classes.endInner}>
              <UpdateIndicator />
              {enableMemoryUseIndicator && <MemoryUseIndicator />}
              <Stack direction="row" alignItems="center" data-tourid="sidebar-button-group">
                {!openScreen && (
                  <AppBarIconButton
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
                    {leftSidebarOpen ? (
                      <ViewSidebarIcon className={classes.flipped} />
                    ) : (
                      <ViewSidebarOutlinedIcon className={classes.flipped} />
                    )}
                  </AppBarIconButton>
                )}
                <AppBarIconButton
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
                  {rightSidebarOpen ? <ViewSidebarIcon /> : <ViewSidebarOutlinedIcon />}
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
                    className={cx(classes.iconButton, { "Mui-selected": userMenuOpen })}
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
                      variant="rounded"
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
