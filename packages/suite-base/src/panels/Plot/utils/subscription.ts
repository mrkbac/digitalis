// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  DELAY,
  expressionTopLevelFields,
  filterComparisons,
  STAMP_FIELDS,
  type MessagePath,
  type MessagePathExpression,
  type MessagePathFilter,
  type MessagePathName,
} from "@digitalis/message-path";
import type { Immutable } from "@digitalis/suite";
import type {
  SubscribePayload,
  SubscriptionPreloadType,
} from "@digitalis/suite-base/players/types";

export function pathToSubscribePayload(
  path: Immutable<MessagePath>,
  preloadType: SubscriptionPreloadType,
): SubscribePayload | undefined {
  const { messagePath: parts, topicName: topic } = path;

  if (parts[0]?.type === "expression") {
    const fields = expressionTopLevelFields(
      // Deeply readonly here; only read
      parts[0].expression as MessagePathExpression,
      topic,
    );
    // Always subscribe to the header so it is available for header stamp mode
    return fields
      ? { topic, preloadType, fields: [...new Set(["header", ...fields])] }
      : { topic, preloadType };
  }

  const firstFieldOrModifier = parts.find(
    (part) => part.type === "name" || part.type === "modifier",
  );

  const isDelay = firstFieldOrModifier?.type === "modifier" && firstFieldOrModifier.name === DELAY;
  if (firstFieldOrModifier?.type === "modifier" && !isDelay) {
    // A modifier before the first field (e.g. `/topic.@product(width, height)`) reads arbitrary
    // fields, so it needs the whole message.
    return { topic, preloadType };
  }

  const firstField: Immutable<MessagePathName> | undefined =
    firstFieldOrModifier?.type === "name" ? firstFieldOrModifier : undefined;
  if (!isDelay && (firstField == undefined || firstField.name.length === 0)) {
    return undefined;
  }

  // Always subscribe to the header so it is available for header stamp mode
  const fields = new Set(["header", ...(firstField ? [firstField.name] : STAMP_FIELDS)]);

  for (const part of parts) {
    // We want to take _all_ of the filters that start the path, since these can
    // be chained
    if (part.type !== "filter") {
      break;
    }

    // Deeply readonly here; only read
    for (const { path: filterPath } of filterComparisons(part as MessagePathFilter)) {
      const field = filterPath[0];
      if (field != undefined) {
        fields.add(field);
      }
    }
  }

  return {
    topic,
    preloadType,
    fields: Array.from(fields),
  };
}
