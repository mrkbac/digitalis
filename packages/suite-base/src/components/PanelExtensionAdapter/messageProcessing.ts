// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as _ from "lodash-es";
import { Opaque } from "ts-essentials";

import { Immutable, MessageConverterContext, Subscription } from "@digitalis/suite";
import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import type { MessageEvent, Topic as PlayerTopic } from "@digitalis/suite-base/players/types";
import { toFrameError } from "@digitalis/suite-base/providers/helpers/extensionSandbox/frameError";
import { InstalledMessageConverter } from "@digitalis/suite-base/types/messageConverters";
import { formatTimeRaw } from "@digitalis/suite-base/util/time";

import type { MessageConverterAlertHandler } from "./types";

// Branded string to ensure that users go through the `converterKey` function to compute a lookup key
export type ConverterKey = Opaque<string, "ConverterKey">;

type TopicSchemaConverterMap = Map<ConverterKey, InstalledMessageConverter[]>;

type ConvertMessageContext = {
  emitAlert?: MessageConverterAlertHandler;
  /** Collects the messages that converters outside the app's page still work on */
  deferred?: DeferredConversions;
};

/**
 * Messages in an output list that are still being converted outside the app's page. They are in
 * place, without their `message`. Nothing may read the lists before `settle` resolved.
 */
export class DeferredConversions {
  readonly #skipped = new WeakSet<MessageEvent>();
  readonly #listsWithSkipped = new WeakSet<readonly MessageEvent[]>();
  #pending: Promise<void>[] = [];

  /**
   * @param list the output list that holds `output`
   * @param conversion resolves to false when the converter skipped the message
   */
  public add(
    output: MessageEvent,
    list: readonly MessageEvent[],
    conversion: Promise<boolean>,
  ): void {
    this.#pending.push(
      conversion.then((isConverted) => {
        if (!isConverted) {
          this.#skipped.add(output);
          this.#listsWithSkipped.add(list);
        }
      }),
    );
  }

  public hasPending(): boolean {
    return this.#pending.length > 0;
  }

  /** Wait for everything added so far. */
  public async settle(): Promise<void> {
    const pending = this.#pending;
    this.#pending = [];
    await Promise.all(pending);
  }

  /** Whether a converter skipped a message of this very list */
  public hasSkipped(list: readonly MessageEvent[]): boolean {
    return this.#listsWithSkipped.has(list);
  }

  /** `messages` without the ones their converter skipped */
  public withoutSkipped<T extends Immutable<MessageEvent>>(messages: readonly T[]): T[] {
    return messages.filter((message) => !this.#skipped.has(message as unknown as MessageEvent));
  }
}

// Create a string lookup key from a message event
//
// The string key uses a newline delimeter to avoid producting the same key for topic/schema name
// values that might concatenate to the same string. i.e. "topic" "schema" and "topics" "chema".
export function converterKey(topic: string, schema: string): ConverterKey {
  return (topic + "\n" + schema) as ConverterKey;
}

/**
 * Convert message into convertedMessages using the keyed converters. Modifies
 * convertedMessages in place for efficiency.
 */
export function convertMessage(
  messageEvent: Immutable<MessageEvent>,
  converters: Immutable<TopicSchemaConverterMap>,
  convertedMessages: MessageEvent[],
  globalVariables?: Readonly<GlobalVariables>,
  context?: ConvertMessageContext,
): void {
  const key = converterKey(messageEvent.topic, messageEvent.schemaName);
  const matchedConverters = converters.get(key);
  for (const converter of matchedConverters ?? []) {
    const emitAlert: MessageConverterContext["emitAlert"] = (alert, alertId) => {
      context?.emitAlert?.(converter, alert, alertId);
    };
    const converterContext: MessageConverterContext = {
      emitAlert,
    };
    const emitError = (error: Error) => {
      emitAlert(
        {
          severity: "error",
          message: `Uncaught error in message converter (${converter.extensionId}) at ${formatTimeRaw(messageEvent.receiveTime)}`,
          error,
        },
        `messageConverterError-${converter.extensionId}`,
      );
    };
    const createOutput = (message: unknown): MessageEvent => ({
      topic: messageEvent.topic,
      schemaName: converter.toSchemaName,
      receiveTime: messageEvent.receiveTime,
      message,
      originalMessageEvent: messageEvent,
      ...(messageEvent.recordId != undefined && { recordId: messageEvent.recordId }),
      // The app's own converters read nothing but the message
      ...(converter.extensionId != undefined && { isConvertedByExtension: true }),
      sizeInBytes: messageEvent.sizeInBytes,
      topicConfig: messageEvent.topicConfig,
    });
    if (converter.convertRemotely && context?.deferred) {
      const output = createOutput(undefined);
      convertedMessages.push(output);
      context.deferred.add(
        output,
        convertedMessages,
        converter.convertRemotely(messageEvent, globalVariables).then((result) => {
          for (const { alert, alertId } of result.alerts) {
            emitAlert(alert, alertId);
          }
          if (result.error) {
            emitError(toFrameError(result.error));
          }
          output.message = result.message;
          return result.message != undefined;
        }),
      );
      continue;
    }
    try {
      const convertedMessage = converter.converter(
        messageEvent.message,
        messageEvent,
        globalVariables,
        converterContext,
      );
      // If the converter returns _undefined_ or _null_ the message is skipped
      if (convertedMessage == undefined) {
        continue;
      }
      convertedMessages.push(createOutput(convertedMessage));
    } catch (e) {
      emitError(e instanceof Error ? e : new Error(typeof e === "string" ? e : JSON.stringify(e)));
    }
  }
}

/**
 * Returns a new map consisting of all items in `a` not present in `b`.
 */
export function mapDifference<K, V>(a: Map<K, V[]>, b: undefined | Map<K, V[]>): Map<K, V[]> {
  const result = new Map<K, V[]>();
  for (const [key, value] of a.entries()) {
    const newValues = _.difference(value, b?.get(key) ?? []);
    if (newValues.length > 0) {
      result.set(key, newValues);
    }
  }
  return result;
}

export type TopicSchemaConversions = {
  // Topics which we are subscribed without a conversion, these are topics we
  // want to receive the original message.
  unconvertedSubscriptionTopics: Set<string>;

  // When a subscription with a convertTo exists, we use this map to lookup a
  // converter which can produce the desired output message schema. The keys for
  // the map are `topic + input schema`.
  //
  // This allows the runtime message event handler logic which builds
  // currentFrame and allFrames to lookup whether the incoming message event has
  // converters to run by looking up the topic + schema of the message event in
  // this map.
  topicSchemaConverters: TopicSchemaConverterMap;
};

/**
 * Builds a set of topics we can render without conversion and a map of
 * converterKey -> converter arguments we use to produce converted messages.
 *
 * This will be memoized for performance so the inputs should be stable.
 */
export function collateTopicSchemaConversions(
  subscriptions: readonly Subscription[],
  sortedTopics: readonly PlayerTopic[],
  messageConverters: undefined | readonly InstalledMessageConverter[],
): TopicSchemaConversions {
  const topicSchemaConverters: TopicSchemaConverterMap = new Map();
  const unconvertedSubscriptionTopics = new Set<string>();

  // Bin the subscriptions into two sets: those which want a conversion and those that do not.
  //
  // For the subscriptions that want a conversion, if the topic schemaName matches the requested
  // convertTo, then we don't need to do a conversion.
  for (const subscription of subscriptions) {
    if (!subscription.convertTo) {
      unconvertedSubscriptionTopics.add(subscription.topic);
      continue;
    }

    // If the convertTo is the same as the original schema for the topic then we don't need to
    // perform a conversion.
    const noConversion = sortedTopics.find(
      (topic) => topic.name === subscription.topic && topic.schemaName === subscription.convertTo,
    );
    if (noConversion) {
      unconvertedSubscriptionTopics.add(noConversion.name);
      continue;
    }

    // Since we don't have an existing topic with out destination schema we need to find
    // a converter that will convert from the topic to the desired schema
    const subscriberTopic = sortedTopics.find((topic) => topic.name === subscription.topic);
    if (!subscriberTopic) {
      continue;
    }

    const key = converterKey(subscription.topic, subscriberTopic.schemaName ?? "<no-schema>");
    let existingConverters = topicSchemaConverters.get(key);

    // We've already stored a converter for this topic to convertTo
    const haveConverter = existingConverters?.find(
      (conv) => conv.toSchemaName === subscription.convertTo,
    );
    if (haveConverter) {
      continue;
    }

    // Find a converter that can go from the original topic schema to the target schema
    const converters = (messageConverters ?? []).filter(
      (conv) =>
        conv.fromSchemaName === subscriberTopic.schemaName &&
        conv.toSchemaName === subscription.convertTo,
    );
    // Prefer 'local' converters over 'org' provided ones
    const converter = _.minBy(converters, (conv) => conv.extensionNamespace ?? "unknown");

    if (converter) {
      existingConverters ??= [];
      existingConverters.push(converter);
      topicSchemaConverters.set(key, existingConverters);
    }
  }

  return { unconvertedSubscriptionTopics, topicSchemaConverters };
}

/**
 * Function to iterate and call function over multiple sorted arrays in sorted order across all items in all arrays.
 * Time complexity is O(t*n) where t is the number of arrays and n is the total number of items in all arrays.
 * Space complexity is O(t) where t is the number of arrays.
 * @param arrays - sorted arrays to iterate over
 * @param compareFn - function called to compare items in arrays. Returns a positive value if left is larger than right,
 *  a negative value if right is larger than left, or zero if both are equal
 * @param forEach - callback to be executed on all items in the arrays to iterate over in sorted order across all arrays
 */
export function forEachSortedArrays<Item>(
  arrays: Immutable<Item[][]>,
  compareFn: (a: Immutable<Item>, b: Immutable<Item>) => number,
  forEach: (item: Immutable<Item>) => void,
): void {
  const cursors: number[] = Array(arrays.length).fill(0);
  if (arrays.length === 0) {
    return;
  }
  for (;;) {
    let minCursorIndex: number | undefined = undefined;
    for (let i = 0; i < cursors.length; i++) {
      const cursor = cursors[i]!;
      const array = arrays[i]!;
      if (cursor >= array.length) {
        continue;
      }
      const item = array[cursor]!;
      if (minCursorIndex == undefined) {
        minCursorIndex = i;
      } else {
        const minItem = arrays[minCursorIndex]![cursors[minCursorIndex]!]!;
        if (compareFn(item, minItem) < 0) {
          minCursorIndex = i;
        }
      }
    }
    if (minCursorIndex == undefined) {
      break;
    }
    const minItem = arrays[minCursorIndex]![cursors[minCursorIndex]!];
    if (minItem != undefined) {
      forEach(minItem);
      cursors[minCursorIndex]!++;
    } else {
      break;
    }
  }
}
