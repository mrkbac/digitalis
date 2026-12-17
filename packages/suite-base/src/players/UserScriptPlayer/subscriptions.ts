// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Immutable } from "@digitalis/suite";
import { mergeSubscriptions } from "@digitalis/suite-base/components/MessagePipeline/subscriptions";
import { SubscribePayload } from "@digitalis/suite-base/players/types";

// A mapping from the subscription to the input topics needed to satisfy
// that request.
type SubscriberInputs = [SubscribePayload, readonly string[] | undefined];

/**
 * Calculates a mapping from topic name to a SubscribePayload containing the
 * minimum `preloadType` necessary to fulfill that request.
 */
export function getPreloadTypes(
  subscriptions: SubscribePayload[],
): Record<string, SubscribePayload> {
  // Consolidate subscriptions to the same topic down to a single payload and ignore `fields`
  const result: Record<string, SubscribePayload> = {};
  for (const { topic, preloadType } of subscriptions) {
    // If at least one preloadType is explicitly "full", we need "full", but default to "partial"
    result[topic] = {
      topic,
      preloadType:
        preloadType === "full" || result[topic]?.preloadType === "full" ? "full" : "partial",
    };
  }
  return result;
}

/**
 * Rewrites the provided array of subscriptions to omit subscriptions to
 * virtual topics and subscribe only to the inputs to those topics, then
 * deduplicates.
 */
export function remapVirtualSubscriptions(
  subscriptions: SubscribePayload[],
  inputsByOutputTopic: Map<string, readonly string[]>,
): Immutable<SubscribePayload[]> {
  // Data-source topics behind a virtual topic; topic converters may read other virtual topics.
  const sourceInputs = (topic: string, seen = new Set<string>()): string[] => {
    const inputs = inputsByOutputTopic.get(topic);
    if (!inputs || seen.has(topic)) {
      return inputs ? [] : [topic];
    }
    seen.add(topic);
    return inputs.flatMap((input) => sourceInputs(input, seen));
  };

  // Pair all subscriptions with their user script input topics (if any)
  const payloadInputsPairs = subscriptions
    .map(
      (v): SubscriberInputs => [
        v,
        inputsByOutputTopic.has(v.topic) ? [...new Set(sourceInputs(v.topic))] : undefined,
      ],
    )
    .filter(([, topics]) => topics?.length !== 0);

  // A modifier argument read by a virtual topic pairs with that topic's inputs
  const sourcePairs = (pairsWith: string[] | undefined) =>
    pairsWith?.some((topic) => inputsByOutputTopic.has(topic)) === true
      ? [...new Set(pairsWith.flatMap((topic) => sourceInputs(topic)))]
      : pairsWith;

  return mergeSubscriptions(
    payloadInputsPairs.flatMap(([subscription, topics]): SubscribePayload[] => {
      const preloadType = subscription.preloadType ?? "partial";
      const pairsWith = sourcePairs(subscription.pairsWith);
      const pairs = pairsWith && { pairsWith };

      // Leave the subscription unmodified if it is not a user script topic
      if (topics == undefined) {
        return [{ ...subscription, ...pairs }];
      }

      // Subscribe to all fields for all topics used by this user script
      // because we can't know what fields the user script actually uses
      // (for now)
      return topics.map((v) => ({
        topic: v,
        preloadType,
        ...pairs,
      }));
    }),
  );
}
