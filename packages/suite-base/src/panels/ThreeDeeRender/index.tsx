// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useSnackbar } from "notistack";
import React, { useMemo } from "react";

import { CameraModelsMap } from "@digitalis/den/image/types";
import { useCrash } from "@digitalis/hooks";
import { Time } from "@digitalis/suite";
import { CaptureErrorBoundary } from "@digitalis/suite-base/components/CaptureErrorBoundary";
import Panel from "@digitalis/suite-base/components/Panel";
import PanelContext from "@digitalis/suite-base/components/PanelContext";
import {
  BuiltinPanelExtensionContext,
  PanelExtensionAdapter,
} from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { useExtensionCatalog } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import { createSyncRoot } from "@digitalis/suite-base/panels/createSyncRoot";
import { SaveConfig } from "@digitalis/suite-base/types/panels";

import { ThreeDeeRender } from "./ThreeDeeRender";
import { InitPanelArgs, InterfaceMode } from "./types";

function initPanel(args: InitPanelArgs, context: BuiltinPanelExtensionContext) {
  const {
    crash,
    interfaceMode,
    testOptions,
    customCameraModels,
    enqueueSnackbarFromParent,
    logError,
  } = args;
  return createSyncRoot(
    <CaptureErrorBoundary onError={crash}>
      <ThreeDeeRender
        context={context}
        interfaceMode={interfaceMode}
        testOptions={testOptions}
        customCameraModels={customCameraModels}
        enqueueSnackbarFromParent={enqueueSnackbarFromParent}
        logError={logError}
      />
    </CaptureErrorBoundary>,
    context.panelElement,
  );
}

type Props = {
  config: Record<string, unknown>;
  saveConfig: SaveConfig<Record<string, unknown>>;
  onDownloadImage?: (blob: Blob, fileName: string) => void;
  debugPicking?: boolean;
};

function ThreeDeeRenderAdapter(interfaceMode: InterfaceMode, props: Props) {
  const crash = useCrash();
  const { enqueueSnackbar } = useSnackbar();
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

  const boundInitPanel = useMemo(
    () =>
      initPanel.bind(undefined, {
        crash,
        interfaceMode,
        testOptions: {
          onDownloadImage: props.onDownloadImage,
          debugPicking: props.debugPicking,
        },
        customCameraModels,
        enqueueSnackbarFromParent: (
          message: string,
          variant?: "default" | "error" | "success" | "warning" | "info",
        ) => {
          enqueueSnackbar(message, { variant: variant ?? "default" });
        },
        logError,
      }),
    [
      crash,
      interfaceMode,
      props.onDownloadImage,
      props.debugPicking,
      customCameraModels,
      enqueueSnackbar,
      logError,
    ],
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
