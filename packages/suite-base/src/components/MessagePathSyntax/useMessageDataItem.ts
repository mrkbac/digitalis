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

import { useCallback, useMemo, useState } from "react";

import { filterMap } from "@digitalis/den/collection";
import { parseConstantPath, parseMessagePath } from "@digitalis/message-path";
import { useMessageReducer } from "@digitalis/suite-base/PanelAPI";
import {
  subscribePayloadFromMessagePath,
  topicArgSubscribePayloads,
} from "@digitalis/suite-base/players/subscribePayloadFromMessagePath";
import { MessageEvent, SubscribePayload } from "@digitalis/suite-base/players/types";

import { TopicArgIndex } from "./TopicArgIndex";
import type { Options, ReducedValue } from "./types";
import {
  MessageAndData,
  NO_MESSAGE,
  useCachedGetMessagePathDataItems,
} from "./useCachedGetMessagePathDataItems";

/**
 * Return an array of MessageAndData[] for matching messages on @param path.
 *
 * The first array item is the oldest matched message, and the last item is the newest.
 *
 * The `historySize` option configures how many matching messages to keep. The default is 1.
 */
export function useMessageDataItem(path: string, options?: Options): ReducedValue["matches"] {
  const { historySize = 1, samplingRequest } = options ?? {};
  const topics: SubscribePayload[] = useMemo(() => {
    const payload = subscribePayloadFromMessagePath(path, "partial", samplingRequest);
    return payload ? [payload, ...topicArgSubscribePayloads(parseMessagePath(path))] : [];
  }, [path, samplingRequest]);
  // One index for the hook's life: a path edit keeps the values of argument fields it still reads
  const [topicArgs] = useState(() => new TopicArgIndex());
  useMemo(() => {
    topicArgs.setPaths([parseMessagePath(path)]);
  }, [path, topicArgs]);

  const cachedGetMessagePathDataItems = useCachedGetMessagePathDataItems([path]);

  const addMessages = useCallback(
    (prevValue: ReducedValue, messageEvents: Readonly<MessageEvent[]>): ReducedValue => {
      if (messageEvents.length === 0) {
        return prevValue;
      }
      const primaryTopic = parseMessagePath(path)?.topicName;
      // Keep the values the kept batch pairs with: a variable change evaluates it again
      topicArgs.addFrame(
        messageEvents,
        filterMap(prevValue.messageEvents, (event) =>
          event.topic === primaryTopic ? event.receiveTime : undefined,
        ),
      );
      // A batch of only the arguments' messages leaves the kept batch as it is. One of any other
      // topic is for the path that is about to replace this one: restore() needs it then
      const keptEvents = messageEvents.some(
        ({ topic }) =>
          topic === primaryTopic || !topics.some((subscription) => subscription.topic === topic),
      )
        ? messageEvents
        : prevValue.messageEvents;

      const newMatches: MessageAndData[] = [];

      // Iterate backwards since our default history size is 1 and we might not need to visit all messages
      // This does mean we need to flip newMatches around since we want to store older items first
      for (let i = messageEvents.length - 1; i >= 0 && newMatches.length < historySize; --i) {
        const messageEvent = messageEvents[i]!;
        const queriedData = cachedGetMessagePathDataItems(path, messageEvent, topicArgs);
        if (queriedData && queriedData.length > 0) {
          newMatches.push({ messageEvent, queriedData });
        }
      }

      // We want older items to be first in the array. Since we iterated backwards
      // we reverse the matches.
      const reversed = newMatches.reverse();
      if (newMatches.length === historySize) {
        return {
          matches: reversed,
          messageEvents: keptEvents,
          path,
        };
      }

      const prevMatches = prevValue.matches;
      return {
        matches: prevMatches.concat(reversed).slice(-historySize),
        messageEvents: keptEvents,
        path,
      };
    },
    [cachedGetMessagePathDataItems, historySize, path, topicArgs, topics],
  );

  const restore = useCallback(
    (prevValue?: ReducedValue): ReducedValue => {
      if (!prevValue) {
        return {
          matches: [],
          messageEvents: [],
          path,
        };
      }

      // re-filter the previous batch of messages
      const newMatches: MessageAndData[] = [];
      for (const messageEvent of prevValue.messageEvents) {
        const queriedData = cachedGetMessagePathDataItems(path, messageEvent, topicArgs);
        if (queriedData && queriedData.length > 0) {
          newMatches.push({ messageEvent, queriedData });
        }
      }

      // Return a new message set if we have matching messages or this is a different path
      // than the path used to fetch the previous set of messages.
      if (newMatches.length > 0 || path !== prevValue.path) {
        return {
          matches: newMatches.slice(-historySize),
          messageEvents: prevValue.messageEvents,
          path,
        };
      }

      return prevValue;
    },
    [cachedGetMessagePathDataItems, historySize, path, topicArgs],
  );

  const reducedValue = useMessageReducer<ReducedValue>({
    topics,
    addMessages,
    restore,
  });

  // No message brings a constant: it is there from the start, and never changes between two
  const constant = useMemo((): ReducedValue["matches"] | undefined => {
    const queriedData = parseConstantPath(path)
      ? cachedGetMessagePathDataItems(path, NO_MESSAGE)
      : undefined;
    return queriedData && queriedData.length > 0
      ? new Array<MessageAndData>(historySize).fill({ messageEvent: NO_MESSAGE, queriedData })
      : undefined;
  }, [cachedGetMessagePathDataItems, historySize, path]);

  return constant ?? reducedValue.matches;
}
