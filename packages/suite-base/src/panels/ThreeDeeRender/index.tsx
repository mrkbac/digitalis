// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import React, { useCallback, useContext, useMemo } from "react";

import { CameraModelsMap } from "@digitalis/den/image/types";
import { useCrash, useLatest } from "@digitalis/hooks";
import { Time } from "@digitalis/suite";
import { CaptureErrorBoundary } from "@digitalis/suite-base/components/CaptureErrorBoundary";
import { OneOffPanelContext } from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import Panel from "@digitalis/suite-base/components/Panel";
import PanelContext, { COPY_ID_SUFFIX } from "@digitalis/suite-base/components/PanelContext";
import {
  BuiltinPanelExtensionContext,
  PanelExtensionAdapter,
} from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { useSettingsHighlight } from "@digitalis/suite-base/components/SettingsTreeEditor/settingsHighlight";
import { useSelectedPanels } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useExtensionCatalog } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { createSyncRoot } from "@digitalis/suite-base/panels/createSyncRoot";
import { SaveConfig } from "@digitalis/suite-base/types/panels";

import { ThreeDeeRender } from "./ThreeDeeRender";
import { InitPanelArgs, InterfaceMode } from "./types";

function initPanel(args: InitPanelArgs, context: BuiltinPanelExtensionContext) {
  const { crash, interfaceMode, customCameraModels, logError, isPeek, showSetting } = args;
  return createSyncRoot(
    <CaptureErrorBoundary onError={crash}>
      <ThreeDeeRender
        context={context}
        interfaceMode={interfaceMode}
        customCameraModels={customCameraModels}
        logError={logError}
        isPeek={isPeek}
        showSetting={showSetting}
      />
    </CaptureErrorBoundary>,
    context.panelElement,
  );
}

type Props = {
  config: Record<string, unknown>;
  saveConfig: SaveConfig<Record<string, unknown>>;
};

function ThreeDeeRenderAdapter(interfaceMode: InterfaceMode, props: Props) {
  const crash = useCrash();
  const panelContext = React.useContext(PanelContext);

  const customCameraModels = useExtensionCatalog(
    (state) => state.installedCameraModels,
  ) as CameraModelsMap;

  const panelLog = panelContext?.log;
  const logError = useMemo(
    () =>
      panelLog
        ? (message: string, error?: Error, time?: Time) => {
            panelLog("error", message, error, time);
          }
        : undefined,
    [panelLog],
  );

  const { setSelectedPanelIds } = useSelectedPanels();
  const { openPanelSettings } = useWorkspaceActions();
  const latestShowSetting = useLatest((path: readonly string[]) => {
    const panelId = panelContext?.id.replace(COPY_ID_SUFFIX, "");
    if (panelId != undefined) {
      setSelectedPanelIds([panelId]);
      openPanelSettings();
      useSettingsHighlight.getState().show(panelId, path);
    }
  });
  // Never changes: another function would start the panel anew
  const showSetting = useCallback(
    (path: readonly string[]) => {
      latestShowSetting.current(path);
    },
    [latestShowSetting],
  );
  // A peek has no settings, like its toolbar
  const isPeek = useContext(OneOffPanelContext)?.isPeek === true;

  const boundInitPanel = useMemo(
    () =>
      initPanel.bind(undefined, {
        crash,
        interfaceMode,
        customCameraModels,
        logError,
        isPeek,
        showSetting: isPeek ? undefined : showSetting,
      }),
    [crash, interfaceMode, customCameraModels, logError, isPeek, showSetting],
  );

  return (
    <PanelExtensionAdapter
      config={props.config}
      highestSupportedConfigVersion={1}
      saveConfig={props.saveConfig}
      initPanel={boundInitPanel}
    />
  );
}

/**
 * The Image panel is a special case of the 3D panel with `interfaceMode` set to `"image"`.
 */
export const ImagePanel = Panel<Record<string, unknown>, Props>(
  Object.assign(ThreeDeeRenderAdapter.bind(undefined, "image"), {
    panelType: "Image",
    defaultConfig: {},
  }),
);

export default Panel(
  Object.assign(ThreeDeeRenderAdapter.bind(undefined, "3d"), {
    panelType: "3D",
    defaultConfig: {},
  }),
);
