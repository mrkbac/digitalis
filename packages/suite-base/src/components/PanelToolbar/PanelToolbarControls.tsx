// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import React, { Ref, useCallback, useContext, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { CompareSidePicker } from "@digitalis/suite-base/components/Compare/CompareSidePicker";
import { OneOffPanelContext } from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import PanelContext from "@digitalis/suite-base/components/PanelContext";
import { usePanelHoldToggle } from "@digitalis/suite-base/components/PanelHold/PanelHold";
import classes from "@digitalis/suite-base/components/PanelToolbar/PanelToolbarControls.module.css";
import ToolbarIconButton from "@digitalis/suite-base/components/PanelToolbar/ToolbarIconButton";
import { NarrowToolbarSlotContext } from "@digitalis/suite-base/components/PanelToolbar/constants";
import { PanelToolbarControlsProps } from "@digitalis/suite-base/components/PanelToolbar/types";
import Stack from "@digitalis/suite-base/components/Stack";
import { useSelectedPanels } from "@digitalis/suite-base/context/CurrentLayoutContext";
import PanelCatalogContext from "@digitalis/suite-base/context/PanelCatalogContext";
import {
  PanelStateStore,
  usePanelStateStore,
} from "@digitalis/suite-base/context/PanelStateContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { Badge } from "@digitalis/suite-base/ui";
import { CloseIcon, LogsIcon, PauseIcon, PinIcon, SettingsIcon } from "@digitalis/theme/src/icons";

import { PanelActionsDropdown } from "./PanelActionsDropdown";

function PanelToolbarControlsComponent(
  props: PanelToolbarControlsProps & { ref?: Ref<HTMLDivElement> },
): React.JSX.Element {
  const { additionalIcons, isUnknownPanel, ref } = props;
  const panelContext = useContext(PanelContext);
  const {
    id: panelId,
    type: panelType,
    showLogs,
    setShowLogs,
    logCount,
    logSeverity,
  } = panelContext ?? {};
  const toggleLogs = () => {
    if (setShowLogs) {
      setShowLogs({ show: !(showLogs ?? false) });
    }
  };
  const panelCatalog = useContext(PanelCatalogContext);
  const oneOff = useContext(OneOffPanelContext);
  const { setSelectedPanelIds } = useSelectedPanels();
  const { openPanelSettings } = useWorkspaceActions();
  const { t } = useTranslation("panelToolbar");
  const inBottomBar = useContext(NarrowToolbarSlotContext) != undefined;

  const holdToggle = usePanelHoldToggle();

  const hasSettingsSelector = useCallback(
    (store: PanelStateStore) => (panelId ? store.settingsTrees[panelId] != undefined : false),
    [panelId],
  );

  const panelInfo = useMemo(
    () => (panelType != undefined ? panelCatalog?.getPanelByType(panelType) : undefined),
    [panelCatalog, panelType],
  );

  const hasSettings = usePanelStateStore(hasSettingsSelector);

  const openSettings = useCallback(async () => {
    if (panelId) {
      setSelectedPanelIds([panelId]);
      openPanelSettings();
    }
  }, [panelId, setSelectedPanelIds, openPanelSettings]);

  // Show the settings button so that panel title is editable, unless we have a custom
  // toolbar in which case the title wouldn't be visible.
  const showSettingsButton =
    oneOff?.isPeek !== true &&
    (panelInfo?.hasCustomToolbar !== true || hasSettings || panelInfo.docs != undefined);

  return (
    <Stack
      direction="row"
      alignItems="center"
      paddingLeft={1}
      ref={ref}
      fullHeight={true}
      className={classes.controls}
    >
      <CompareSidePicker />
      {additionalIcons}
      {/* The bottom bar has no room: there it is in the panel's menu */}
      {holdToggle && !inBottomBar && (
        <ToolbarIconButton
          className={classes.hold}
          title={holdToggle.title}
          onClick={holdToggle.toggle}
        >
          <PauseIcon color={holdToggle.isHeld ? "primary" : undefined} />
        </ToolbarIconButton>
      )}
      {(!inBottomBar || (logCount ?? 0) > 0) && (
        <Badge
          color={logSeverity === "error" ? "error" : logSeverity === "warn" ? "warning" : "info"}
          variant="dot"
          invisible={(logCount ?? 0) === 0}
          className={classes.logsBadge}
        >
          <ToolbarIconButton
            data-has-state={(logCount ?? 0) > 0 ? "" : undefined}
            disabled={(logCount ?? 0) === 0}
            title={
              showLogs === true
                ? "Hide logs"
                : `Show logs${(logCount ?? 0) > 0 ? ` (${logCount})` : ""}`
            }
            onClick={toggleLogs}
          >
            <LogsIcon color={showLogs === true ? "primary" : undefined} />
          </ToolbarIconButton>
        </Badge>
      )}
      {/* In the bottom bar, settings is the first item of the panel's menu: room for more tabs */}
      {showSettingsButton && !inBottomBar && (
        <ToolbarIconButton title={t("panelSettings")} onClick={openSettings}>
          <SettingsIcon />
        </ToolbarIconButton>
      )}
      {oneOff ? (
        // Not in the layout: no layout actions, but a way into it and out.
        <>
          <ToolbarIconButton title={t("pinToLayout")} onClick={oneOff.pin}>
            <PinIcon />
          </ToolbarIconButton>
          <ToolbarIconButton title={t("close")} onClick={oneOff.close}>
            <CloseIcon />
          </ToolbarIconButton>
        </>
      ) : (
        <PanelActionsDropdown
          isUnknownPanel={isUnknownPanel}
          openSettings={inBottomBar && showSettingsButton ? openSettings : undefined}
        />
      )}
    </Stack>
  );
}

PanelToolbarControlsComponent.displayName = "PanelToolbarControls";

// Keep controls, which don't change often, in a pure component in order to avoid re-rendering the
// whole PanelToolbar when only children change.
export const PanelToolbarControls = React.memo(PanelToolbarControlsComponent);
