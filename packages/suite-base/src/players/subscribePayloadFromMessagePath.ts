// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  isConstantPath,
  MessagePath,
  parseMessagePath,
  topicArgsOf,
  topLevelFields,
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

  if (!parsedPath || isConstantPath(parsedPath)) {
    return undefined;
  }

  const fields = topLevelFields(parsedPath);
  return {
    topic: parsedPath.topicName,
    preloadType: preloadType ?? "partial",
    ...(fields && { fields }),
    ...(samplingRequest && { samplingRequest }),
  };
}

/**
 * Subscriptions for reading `paths`, and other topics they pair with. Their messages keep the
 * header, for values placed by its stamp.
 */
export function stampedSubscribePayloads(paths: readonly string[]): SubscribePayload[] {
  return paths.flatMap((path) => {
    const payload = subscribePayloadFromMessagePath(path);
    return payload
      ? [
          payload.fields ? { ...payload, fields: [...payload.fields, "header"] } : payload,
          ...topicArgSubscribePayloads(parseMessagePath(path)),
        ]
      : [];
  });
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
