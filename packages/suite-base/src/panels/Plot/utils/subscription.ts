// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { isConstantPath, topLevelFields, type MessagePath } from "@digitalis/message-path";
import type { Immutable } from "@digitalis/suite";
import type {
  SubscribePayload,
  SubscriptionPreloadType,
} from "@digitalis/suite-base/players/types";

/** The subscription for a plotted path; undefined for a whole message, which has no value to plot,
 * and for a constant. */
export function pathToSubscribePayload(
  path: Immutable<MessagePath>,
  preloadType: SubscriptionPreloadType,
): SubscribePayload | undefined {
  const { messagePath: parts, topicName: topic } = path;
  const first = parts.find((part) => part.type !== "filter");
  if (isConstantPath(path) || first == undefined || (first.type === "name" && first.name === "")) {
    return undefined;
  }
  const fields = topLevelFields(path);
  // Always subscribe to the header so it is available for header stamp mode
  return fields
    ? { topic, preloadType, fields: [...new Set(["header", ...fields])] }
    : { topic, preloadType };
}
