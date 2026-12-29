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

import explained from "./explained.ts.template";
import locationFix from "./locationFix.ts.template";
import marker from "./marker.ts.template";
import multipleInputs from "./multipleInputs.ts.template";
import skeleton from "./skeleton.ts.template";

export default [
  {
    name: "Empty script",
    description: "Only what every script needs",
    template: skeleton,
  },
  {
    name: "Empty script with comments",
    description: "Explains each part",
    template: explained,
  },
  {
    name: "Markers",
    description: "A script that publishes one or more markers",
    template: marker,
  },
  {
    name: "Multiple inputs",
    description: "A script that receives inputs on multiple topics",
    template: multipleInputs,
  },
  {
    name: "GPS location",
    description: "A script that publishes foxglove.LocationFix",
    template: locationFix,
  },
];
