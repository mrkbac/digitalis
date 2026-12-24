// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { CameraInfo, CameraModelBuilder } from "@digitalis/suite";

export type CameraModelsMap = Map<
  string,
  {
    extensionId: string;
    extensionNamespace?: string;
    modelBuilder: CameraModelBuilder;
    /**
     * For a model that runs outside the app's page: `modelBuilder` only knows calibrations this has
     * loaded. Returns undefined when it knows this one.
     */
    prepare?: (cameraInfo: CameraInfo) => Promise<void> | undefined;
    /** Where the model runs, if not in the app's page */
    sandbox?: string;
  }
>;
