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

import type { TextRange } from "./scriptLanguage/types";

export type Script = {
  /** Of a user script. Names can be the same. */
  id?: string;
  filePath: string;
  code: string;
  /** The code in the layout when it was last read. Of a user script. */
  savedCode?: string;
  readOnly: boolean;
  /** Selected when the file opens. */
  selection?: TextRange;
};
