// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2019-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { RosObject } from "@digitalis/suite-base/players/types";

export type InteractionData = {
  readonly topic: string | undefined;
  readonly highlighted?: boolean;
  readonly originalMessage: RosObject;
  /** The values of the selected point or part of the object */
  readonly instanceRows: DetailRow[] | undefined;
  /** When it was measured */
  readonly caption?: string;
};

/** Undefined: not read yet */
export type DetailRow = { key: string; value: string | number | undefined };

export type HoverEntityInfo = {
  topic?: string;
  entityId: string;
  /** When it was measured, for one scan of several */
  caption?: string;
  rows: DetailRow[];
};

export type HoverTooltipProperties = Readonly<{
  entities: HoverEntityInfo[];
  position: { clientX: number; clientY: number };
  /** The panel can be in a window of its own */
  canvas: HTMLCanvasElement | null;
}>;
