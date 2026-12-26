// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Object3DEventMap } from "three";

import { ImageModeConfig } from "@digitalis/suite-base/panels/ThreeDeeRender/IRenderer";
import { DEFAULT_IMAGE_CONFIG } from "@digitalis/suite-base/panels/ThreeDeeRender/settingsNodes/imageMode";

export interface ImageModeEventMap extends Object3DEventMap {
  hasModifiedViewChanged: object;
}

/** A pixel of the shown image, with the size of the image it was picked in */
export type ImagePixel = { topic: string; x: number; y: number; width: number; height: number };

export type ConfigWithDefaults = ImageModeConfig & typeof DEFAULT_IMAGE_CONFIG;
