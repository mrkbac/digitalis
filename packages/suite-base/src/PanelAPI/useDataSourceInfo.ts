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

import { useMemo } from "react";

import { Immutable } from "@digitalis/suite";
import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectPlayerCapabilities,
  selectPlayerId,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { Topic } from "@digitalis/suite-base/players/types";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

function selectDatatypes(ctx: MessagePipelineContext) {
  return ctx.datatypes;
}

function selectTopics(ctx: MessagePipelineContext) {
  return ctx.sortedTopics;
}

function selectServices(ctx: MessagePipelineContext) {
  return ctx.sortedServices;
}

// Metadata about the source of data currently being displayed.
// This is not expected to change often, usually when changing data sources. It has no time
// range on purpose: on a live connection that moves with every update and would re-render every user.
export type DataSourceInfo = {
  topics: readonly Topic[];
  services: string[];
  datatypes: RosDatatypes;
  capabilities: string[];
  playerId: string;
};

/**
 * Data source info" encapsulates **rarely-changing** metadata about the source from which
 * Digitalis is loading data.
 *
 * A data source might be a local file, a remote file, or a streaming source.
 */
export function useDataSourceInfo(): Immutable<DataSourceInfo> {
  const datatypes = useMessagePipeline(selectDatatypes);
  const topics = useMessagePipeline(selectTopics);
  const services = useMessagePipeline(selectServices);
  const capabilities = useMessagePipeline(selectPlayerCapabilities);
  const playerId = useMessagePipeline(selectPlayerId);

  // we want the returned object to have a stable identity
  return useMemo(() => {
    return {
      topics,
      services,
      datatypes,
      capabilities,
      playerId,
    };
  }, [capabilities, datatypes, playerId, services, topics]);
}
