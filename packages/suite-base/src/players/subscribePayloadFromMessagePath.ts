// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  DELAY,
  expressionTopLevelFields,
  filterComparisons,
  MessagePath,
  parseMessagePath,
  STAMP_FIELDS,
  topicArgsOf,
} from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";

import { SubscriptionPreloadType, SubscribePayload } from "./types";

/**
 * Builds a SubscribePayload from a message path, requesting a specific field of the message if the
 * message path resolves to a field name.
 */
export function subscribePayloadFromMessagePath(
  path: string,
  preloadType?: SubscriptionPreloadType,
  samplingRequest?: SubscribePayload["samplingRequest"],
): undefined | SubscribePayload {
  const parsedPath = parseMessagePath(path);

  if (!parsedPath) {
    return undefined;
  }

  const [first] = parsedPath.messagePath;
  if (first?.type === "expression") {
    const fields = expressionTopLevelFields(first.expression, parsedPath.topicName);
    const payload: SubscribePayload = {
      topic: parsedPath.topicName,
      preloadType: preloadType ?? "partial",
    };
    if (fields) {
      payload.fields = fields;
    }
    if (samplingRequest) {
      payload.samplingRequest = samplingRequest;
    }
    return payload;
  }

  // A modifier before the first field (e.g. `/topic.@product(width, height)`) reads arbitrary
  // fields, so it needs the whole message.
  const firstFieldOrModifier = parsedPath.messagePath.find(
    (element) => element.type === "name" || element.type === "modifier",
  );
  // Only `.@delay` is known to read just the stamp, which spares loading whole images.
  const firstFields =
    firstFieldOrModifier?.type === "name"
      ? [firstFieldOrModifier.name]
      : firstFieldOrModifier?.type === "modifier" && firstFieldOrModifier.name === DELAY
        ? STAMP_FIELDS
        : undefined;

  if (!firstFields) {
    const payload: SubscribePayload = {
      topic: parsedPath.topicName,
      preloadType: preloadType ?? "partial",
    };
    if (samplingRequest) {
      payload.samplingRequest = samplingRequest;
    }
    return payload;
  }

  // A filter on the message itself (`/topic{mode==2}.state`) reads its own field too
  const fields = new Set(firstFields);
  for (const element of parsedPath.messagePath) {
    if (element === firstFieldOrModifier) {
      break;
    }
    if (element.type === "filter") {
      for (const comparison of filterComparisons(element)) {
        if (comparison.path[0] != undefined) {
          fields.add(comparison.path[0]);
        }
      }
    }
  }
  const payload: SubscribePayload = {
    topic: parsedPath.topicName,
    preloadType: preloadType ?? "partial",
    fields: [...fields],
  };
  if (samplingRequest) {
    payload.samplingRequest = samplingRequest;
  }
  return payload;
}

/**
 * Subscriptions for the fields of other topics that `path` reads as modifier arguments, e.g. `/b`
 * for `/a.data.@sub(/b.value)`. Every reader of a path subscribes to these too.
 */
export function topicArgSubscribePayloads(
  path: Immutable<MessagePath> | undefined,
  preloadType: SubscriptionPreloadType = "partial",
): SubscribePayload[] {
  return path
    ? topicArgsOf(path).map(({ topicName, path: fields }) => ({
        topic: topicName,
        preloadType,
        // The first part is always a field name
        fields: [String(fields[0]!)],
        pairsWith: [path.topicName],
      }))
    : [];
}
