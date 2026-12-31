// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { lazy, MouseEvent, Suspense, SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import classes from "@digitalis/suite-base/components/AppSettingsDialog/AppSettingsDialog.module.css";
import { APP_SETTINGS_ABOUT_ITEMS } from "@digitalis/suite-base/components/AppSettingsDialog/constants";
import { AppSettingsTab } from "@digitalis/suite-base/components/AppSettingsDialog/types";
import { Dialog } from "@digitalis/suite-base/components/BackClosable";
import CopyButton from "@digitalis/suite-base/components/CopyButton";
import LichtblickLogoText from "@digitalis/suite-base/components/LichtblickLogoText";
import Stack from "@digitalis/suite-base/components/Stack";
import { APP_CONFIG } from "@digitalis/suite-base/constants/config";
import { useOrganization } from "@digitalis/suite-base/context/OrganizationContext";
import {
  useWorkspaceStore,
  WorkspaceContextStore,
} from "@digitalis/suite-base/context/Workspace/WorkspaceContext";
import { useAppConfigurationValue } from "@digitalis/suite-base/hooks/useAppConfigurationValue";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import {
  Button,
  Checkbox,
  DialogActions,
  DialogProps,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Link,
  Tab,
  Tabs,
  Typography,
  useMediaQuery,
} from "@digitalis/suite-base/ui";
import { useTheme } from "@digitalis/theme";
import { CloseIcon } from "@digitalis/theme/src/icons";

import { LocalResourceFolders } from "./LocalResourceFolders";
import {
  ColorSchemeSettings,
  CompactPanelsSettings,
  MessageFramerate,
  StepSize,
  LiveHistorySettings,
  TailscaleServerSettings,
  TimeFormat,
  TimezoneSettings,
} from "./settings";
import { useActiveTab } from "./useActiveTab";

// Lazy so the extension list (data grid, markdown) stays out of the startup bundle.
const ExtensionsSettings = lazy(
  async () => await import("@digitalis/suite-base/components/ExtensionsSettings"),
);
// Lazy so the changelog text and markdown renderer load only when the tab opens.
const AgentSettings = lazy(async () => ({
  default: (await import("@digitalis/suite-base/components/AgentChat/AgentSettings")).AgentSettings,
}));
const Changelog = lazy(async () => await import("@digitalis/suite-base/components/Changelog"));

function SettingsSyncHint(): React.JSX.Element | undefined {
  const { t } = useTranslation("appSettings");
  const organization = useOrganization();
  return organization.status === "authenticated" &&
    organization.session.personal?.permissions.includes("settings:write") === true ? (
    <Typography variant="body2" color="text.secondary">
      {t("followsAccount")}
    </Typography>
  ) : undefined;
}

const selectPreferencesRequest = (store: WorkspaceContextStore) => store.dialogs.preferences;

export function AppSettingsDialog(
  props: DialogProps & { activeTab?: AppSettingsTab },
): React.JSX.Element {
  const { t } = useTranslation("appSettings");
  const { activeTab: _activeTab } = props;
  const preferencesRequest = useWorkspaceStore(selectPreferencesRequest);
  const [activeTab, setActiveTab] = useActiveTab(preferencesRequest, _activeTab);
  const [debugModeEnabled = false, setDebugModeEnabled] = useAppConfigurationValue<boolean>(
    AppSetting.SHOW_DEBUG_PANELS,
  );
  const [memoryIndicatorEnabled = false, setMemoryIndicatorEnabled] =
    useAppConfigurationValue<boolean>(AppSetting.ENABLE_MEMORY_USE_INDICATOR);
  const [gpuPointFilterEnabled = true, setGpuPointFilterEnabled] =
    useAppConfigurationValue<boolean>(AppSetting.GPU_POINT_FILTER);
  const [extensionSandboxEnabled = true, setExtensionSandboxEnabled] =
    useAppConfigurationValue<boolean>(AppSetting.EXTENSION_SANDBOX);
  const theme = useTheme();
  const smUp = useMediaQuery(theme.breakpoints.up("sm"));
  const narrow = useNarrowWindow();

  const handleTabChange = (_event: SyntheticEvent, newValue: AppSettingsTab) => {
    setActiveTab(newValue);
  };

  const handleClose = (event: MouseEvent<HTMLElement>) => {
    if (props.onClose != undefined) {
      props.onClose(event, "backdropClick");
    }
  };

  return (
    <Dialog
      {...props}
      fullWidth
      maxWidth="md"
      fullScreen={narrow}
      classes={{ paper: narrow ? classes.narrowPaper : undefined }}
      data-testid={`AppSettingsDialog--${activeTab}`}
    >
      <DialogTitle className={classes.dialogTitle}>
        {t("settings")}
        <IconButton edge="end" onClick={handleClose}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <div className={cx(classes.layoutGrid, narrow && classes.narrowGrid)}>
        <Tabs
          value={activeTab}
          orientation={smUp ? "vertical" : "horizontal"}
          // A row of tabs wider than a phone scrolls instead of cutting the last ones off
          variant={smUp ? "standard" : "scrollable"}
          onChange={handleTabChange}
        >
          <Tab className={classes.tab} label={t("general")} value="general" />
          <Tab className={classes.tab} label={t("agent")} value="agent" />
          <Tab className={classes.tab} label={t("extensions")} value="extensions" />
          <Tab className={classes.tab} label={t("advanced")} value="advanced" />
          <Tab className={classes.tab} label={t("whatsNew")} value="changelog" />
          <Tab className={classes.tab} label={t("about")} value="about" />
        </Tabs>
        <Stack direction="row" fullHeight overflowY="auto" style={{ scrollbarGutter: "stable" }}>
          <section
            className={cx(classes.tabPanel, activeTab === "general" && classes.tabPanelActive)}
          >
            <Stack gap={2}>
              <ColorSchemeSettings />
              <CompactPanelsSettings />
              <TimezoneSettings />
              <TimeFormat orientation={smUp ? "horizontal" : "vertical"} />
              <MessageFramerate />
              <StepSize />
              <LiveHistorySettings />
              <LocalResourceFolders />
              <SettingsSyncHint />
            </Stack>
          </section>

          <section
            className={cx(classes.tabPanel, activeTab === "agent" && classes.tabPanelActive)}
          >
            {activeTab === "agent" && (
              <Suspense fallback={undefined}>
                <AgentSettings />
              </Suspense>
            )}
          </section>

          <section
            className={cx(classes.tabPanel, activeTab === "extensions" && classes.tabPanelActive)}
          >
            <Stack gap={2}>
              <Suspense>
                <ExtensionsSettings />
              </Suspense>
            </Stack>
          </section>

          <section
            className={cx(classes.tabPanel, activeTab === "advanced" && classes.tabPanelActive)}
          >
            <Stack gap={1}>
              <FormControlLabel
                className={classes.formControlLabel}
                control={
                  <Checkbox
                    className={classes.checkbox}
                    checked={debugModeEnabled}
                    onChange={(_, checked) => {
                      void setDebugModeEnabled(checked);
                    }}
                  />
                }
                label={t("debugModeDescription")}
              />
              <FormControlLabel
                className={classes.formControlLabel}
                control={
                  <Checkbox
                    className={classes.checkbox}
                    checked={memoryIndicatorEnabled}
                    onChange={(_, checked) => {
                      void setMemoryIndicatorEnabled(checked);
                    }}
                  />
                }
                label={t("memoryUseIndicatorDescription")}
              />
              <FormControlLabel
                className={classes.formControlLabel}
                control={
                  <Checkbox
                    className={classes.checkbox}
                    checked={gpuPointFilterEnabled}
                    onChange={(_, checked) => {
                      void setGpuPointFilterEnabled(checked);
                    }}
                  />
                }
                label={t("gpuPointFilterDescription")}
              />
              <TailscaleServerSettings />
              <FormControlLabel
                className={classes.formControlLabel}
                control={
                  <Checkbox
                    className={classes.checkbox}
                    checked={extensionSandboxEnabled}
                    onChange={(_, checked) => {
                      void setExtensionSandboxEnabled(checked);
                    }}
                  />
                }
                label={t("extensionSandboxDescription")}
              />
            </Stack>
          </section>

          <section
            className={cx(classes.tabPanel, activeTab === "changelog" && classes.tabPanelActive)}
          >
            {activeTab === "changelog" && (
              <Suspense>
                <Changelog />
              </Suspense>
            )}
          </section>

          <section
            className={cx(classes.tabPanel, activeTab === "about" && classes.tabPanelActive)}
          >
            <Stack gap={2} alignItems="flex-start">
              <header>
                <LichtblickLogoText color="inherit" className={classes.logo} />
              </header>
              <Stack direction="row" alignItems="center" gap={1}>
                <Typography variant="body2">
                  {APP_CONFIG.productName} version {APP_CONFIG.version}
                </Typography>
                <CopyButton size="small" getText={() => APP_CONFIG.version} />
              </Stack>
              {Array.from(APP_SETTINGS_ABOUT_ITEMS.values()).map((item) => {
                return (
                  <Stack key={item.subheader} gap={1}>
                    {item.subheader && <Typography>{item.subheader}</Typography>}
                    {item.links.map((link) => (
                      <Link
                        variant="body2"
                        key={link.title}
                        data-testid={link.title}
                        href={link.url}
                        target="_blank"
                      >
                        {link.title}
                      </Link>
                    ))}
                  </Stack>
                );
              })}
            </Stack>
          </section>
        </Stack>
      </div>
      <DialogActions className={classes.dialogActions}>
        <Button variant="outlined" onClick={handleClose}>
          Done
        </Button>
      </DialogActions>
    </Dialog>
  );
}
