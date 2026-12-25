// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as Comlink from "@foxglove/comlink";

import { Immutable } from "@digitalis/suite";

import type { GetViewportDatasetsResult, Viewport } from "./IDatasetsBuilder";
import { TimestampDatasetsBuilderImpl } from "./TimestampDatasetsBuilderImpl";
import { packDataset, packedBuffers } from "../utils/packedDataset";

/** Hands the points over in columns, which is far cheaper than copying them as objects */
class PackingDatasetsBuilder extends TimestampDatasetsBuilderImpl {
  public override getViewportDatasets(viewport: Immutable<Viewport>): GetViewportDatasetsResult {
    const result = super.getViewportDatasets(viewport);
    const datasetsByConfigIndex = result.datasetsByConfigIndex.map(
      (dataset) => dataset && ("points" in dataset ? dataset : packDataset(dataset)),
    );
    return Comlink.transfer(
      { ...result, datasetsByConfigIndex },
      packedBuffers(datasetsByConfigIndex),
    );
  }
}

Comlink.expose(new PackingDatasetsBuilder());
