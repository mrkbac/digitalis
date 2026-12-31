// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { CameraModelsMap } from "@digitalis/den/image/types";
import { useCrash } from "@digitalis/hooks";
import { Time } from "@digitalis/suite";
import { BuiltinPanelExtensionContext } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { FollowMode } from "@digitalis/suite-base/panels/ThreeDeeRender/IRenderer";
import { CameraState } from "@digitalis/suite-base/panels/ThreeDeeRender/camera";

export type InterfaceMode = "3d" | "image";

export type Shared3DPanelState = {
  cameraState: CameraState;
  followMode: FollowMode;
  followTf: undefined | string;
};

export type ThreeDeeRenderProps = {
  context: BuiltinPanelExtensionContext;
  interfaceMode: InterfaceMode;
  customCameraModels: CameraModelsMap;
  /** Allow for logging errors to panel logs */
  logError?: (message: string, error?: Error, time?: Time) => void;
  /** Shown for a quick look: it doesn't read the whole transform history */
  isPeek?: boolean;
  /** Opens this panel's settings in the sidebar and points at the row at `path` */
  showSetting?: (path: readonly string[]) => void;
};

export type InitPanelArgs = {
  crash: ReturnType<typeof useCrash>;
  interfaceMode: InterfaceMode;
  customCameraModels: CameraModelsMap;
  logError?: (message: string, error?: Error, time?: Time) => void;
  isPeek?: boolean;
  showSetting?: (path: readonly string[]) => void;
};
