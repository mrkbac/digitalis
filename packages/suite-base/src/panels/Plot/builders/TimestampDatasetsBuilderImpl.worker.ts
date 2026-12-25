// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as Comlink from "@foxglove/comlink";

import { Immutable } from "@digitalis/suite";

import type { Viewport } from "./IDatasetsBuilder";
import { TimestampDatasetsBuilderImpl } from "./TimestampDatasetsBuilderImpl";
import { packDataset, packedBuffers } from "../utils/packedDataset";

const builder = new TimestampDatasetsBuilderImpl();
const getUnpackedDatasets = builder.getViewportDatasets.bind(builder);

Comlink.expose(
  Object.assign(builder, {
    /** Hands the points over in columns, which is far cheaper than copying them as objects */
    getViewportDatasets(viewport: Immutable<Viewport>) {
      const result = getUnpackedDatasets(viewport);
      const datasetsByConfigIndex = result.datasetsByConfigIndex.map(
        (dataset) => dataset && packDataset(dataset),
      );
      return Comlink.transfer(
        { ...result, datasetsByConfigIndex },
        packedBuffers(datasetsByConfigIndex),
      );
    },
  }),
);
