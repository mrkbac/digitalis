// SPDX-License-Identifier: MPL-2.0

import { createContext, useCallback, useContext } from "react";

import { useShallowMemo } from "@digitalis/hooks";
import { Immutable, MessageEvent } from "@digitalis/suite";
import { useMessageReducer } from "@digitalis/suite-base/PanelAPI";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";

import { formatPeekValue } from "./peekFields";
import { fieldValues } from "./unfoldTopics";

type MessagesByTopic = ReadonlyMap<string, Immutable<MessageEvent>>;

const LatestMessages = createContext<MessagesByTopic>(new Map());

const addMessages = (
  previous: MessagesByTopic,
  events: readonly Immutable<MessageEvent>[],
): MessagesByTopic =>
  new Map([...previous, ...events.map((event) => [event.topic, event] as const)]);

/** Reads the unfolded topics. Only the values render again with each message, not the list. */
export function UnfoldedValuesProvider({
  topics: requestedTopics,
  children,
}: {
  topics: readonly string[];
  children: React.ReactNode;
}): React.JSX.Element {
  const topics = useShallowMemo(requestedTopics);
  // Called again when the topics change: a folded one's message goes
  const restore = useCallback(
    (previous: MessagesByTopic | undefined): MessagesByTopic =>
      new Map([...(previous ?? [])].filter(([topic]) => topics.includes(topic))),
    [topics],
  );
  const messages = useMessageReducer({ topics, restore, addMessages });
  return <LatestMessages.Provider value={messages}>{children}</LatestMessages.Provider>;
}

const MAX_LISTED = 4;

/** The current value of a field in an unfolded topic. */
export function FieldValue({
  topicName,
  keys,
}: {
  topicName: string;
  keys: readonly string[];
}): React.ReactNode {
  const message = useContext(LatestMessages).get(topicName)?.message;
  const { formatTime } = useAppTimeFormat();
  const format = useCallback(
    (value: unknown) =>
      value == undefined
        ? undefined
        : // A row has one line
          formatPeekValue(value, formatTime, 2)?.replaceAll(/\s*\n\s*/g, " "),
    [formatTime],
  );
  const values = fieldValues(message, keys, MAX_LISTED + 1);
  const texts = values.slice(0, MAX_LISTED).map(format);
  return texts.some((text) => text != undefined)
    ? texts.map((text) => text ?? "—").join(", ") + (values.length > MAX_LISTED ? ", …" : "")
    : undefined;
}
