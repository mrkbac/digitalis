// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import memoizeWeak from "memoize-weak";

import { Immutable as Im, MessageEvent } from "@digitalis/suite";
import { mergeSubscriptions } from "@digitalis/suite-base/components/MessagePipeline/subscriptions";
import {
  MessageBlock,
  PlayerAlert,
  PlayerState,
  Progress,
  SubscribePayload,
  Topic,
  TopicStats,
} from "@digitalis/suite-base/players/types";

import { BlockTopicProcessor } from "./BlockTopicProcessor";

export type TopicAliasMap = Map<string, string[]>;
type MessageBlocks = readonly (undefined | MessageBlock)[];

/**
 * AliasingStateProcessor applies topic aliases to player state and subscriptions.
 *
 * Note: it uses a set of memoized members to keep referential equality for the output player state
 * when the input is unchanged. This is important for downstream consumers which rely on referential
 * equality to detect changes and to avoid doing work when there are no changes.
 */
export class AliasingStateProcessor {
  #alerts: PlayerAlert[] = [];

  /** Source topic to a list of aliases for the topic */
  #mapping: Im<TopicAliasMap>;

  /** Aliased topic back to the source topic */
  #inverseMapping: Im<TopicAliasMap>;

  #blockProcessors: BlockTopicProcessor[] = [];

  public constructor(mapping: Im<TopicAliasMap>, alerts?: PlayerAlert[]) {
    this.#mapping = mapping;
    this.#alerts = alerts ?? [];
    this.#inverseMapping = invertAliasMap(mapping);

    this.#blockProcessors = Array.from(mapping.entries()).map(
      ([topic, aliases]) => new BlockTopicProcessor(topic, aliases),
    );
  }

  /**
   * Aliases topics in a player state to a new player state with all topic name aliases
   * applied.
   *
   * Subscriptions are aliased to include the mapped and unmapped topics.
   */
  public process(playerState: PlayerState, subscriptions: Im<SubscribePayload[]>): PlayerState {
    const newState = {
      ...playerState,
      activeData: playerState.activeData ? { ...playerState.activeData } : undefined,
    };

    if (newState.activeData) {
      newState.activeData.topics = this.#aliasTopics(newState.activeData.topics);
      newState.activeData.messages = this.#aliasMessages(newState.activeData.messages);
      if (newState.activeData.publishedTopics) {
        newState.activeData.publishedTopics = this.#aliasPublishedTopics(
          newState.activeData.publishedTopics,
        );
      }
      if (newState.activeData.subscribedTopics) {
        newState.activeData.subscribedTopics = this.#aliasSubscribedTopics(
          newState.activeData.subscribedTopics,
          subscriptions,
        );
      }

      newState.activeData.topicStats = this.#aliasTopicStats(newState.activeData.topicStats);
    }

    if (newState.progress.messageCache) {
      newState.progress = this.#aliasProgress(newState.progress);
    }

    newState.alerts = this.#addAlerts(newState.alerts);

    return newState;
  }

  public aliasSubscriptions = memoizeWeak(
    (subcriptions: SubscribePayload[]): SubscribePayload[] => {
      const sources = (topic: string) => this.#inverseMapping.get(topic) ?? [topic];
      // An alias and its source may both be subscribed: one payload per topic, or the player keeps
      // only the last (losing its `pairsWith` or fields)
      const aliased = subcriptions.flatMap((sub) => {
        // The reading topics a modifier argument pairs with may be aliases, too
        const paired = sub.pairsWith
          ? { ...sub, pairsWith: [...new Set(sub.pairsWith.flatMap(sources))] }
          : sub;
        const mappings = this.#inverseMapping.get(sub.topic);
        if (!mappings) {
          return paired;
        }

        return mappings.map((topic) => ({
          ...paired,
          topic,
        }));
      });
      // Freshly built payloads, so dropping the readonly view is safe
      return mergeSubscriptions(aliased) as SubscribePayload[];
    },
  );

  #addAlerts = memoizeWeak((existing: PlayerAlert[] | undefined): PlayerAlert[] | undefined => {
    return (existing ?? []).concat(this.#alerts);
  });

  // Blocks are replaced, never changed, when they load; so only new blocks are aliased again
  #aliasedBlocks = new WeakMap<MessageBlock, MessageBlock>();

  #aliasBlocks = memoizeWeak((blocks: MessageBlocks): MessageBlocks => {
    return blocks.map((block, idx) => {
      if (!block) {
        return undefined;
      }
      const existing = this.#aliasedBlocks.get(block);
      if (existing) {
        return existing;
      }

      const messagesByTopic = this.#blockProcessors.reduce((acc, processor) => {
        return {
          ...acc,
          ...processor.aliasBlock(block, idx),
        };
      }, block.messagesByTopic);

      const aliased = { ...block, messagesByTopic };
      this.#aliasedBlocks.set(block, aliased);
      return aliased;
    });
  });

  #aliasProgress = memoizeWeak((progress: Progress): Progress => {
    if (progress.messageCache == undefined) {
      return progress;
    }
    const newProgress: Progress = {
      ...progress,
      messageCache: {
        ...progress.messageCache,
        blocks: this.#aliasBlocks(progress.messageCache.blocks),
      },
    };
    return newProgress;
  });

  #aliasMessages = memoizeWeak((messages: Im<MessageEvent[]>): Im<MessageEvent[]> => {
    const mappedMessages: MessageEvent[] = [];

    for (const msg of messages) {
      mappedMessages.push(msg);
      const mappings = this.#mapping.get(msg.topic);
      if (mappings) {
        for (const topic of mappings) {
          mappedMessages.push({ ...msg, topic });
        }
      }
    }

    return mappedMessages;
  });

  #aliasPublishedTopics = memoizeWeak(
    (topics: Map<string, Set<string>>): Map<string, Set<string>> => {
      const mappedTopics = new Map<string, Set<string>>();
      for (const [key, values] of topics) {
        const mappedValues = [...values].flatMap((value) => this.#mapping.get(value) ?? value);
        mappedTopics.set(key, new Set([...values, ...mappedValues]));
      }
      return mappedTopics;
    },
  );

  #aliasSubscribedTopics = memoizeWeak(
    (
      topics: Map<string, Set<string>>,
      subcriptions: Im<SubscribePayload[]>,
    ): Map<string, Set<string>> => {
      const subscribedTopics = new Set(subcriptions.map((sub) => sub.topic));
      const mappedTopics = new Map<string, Set<string>>();
      for (const [id, values] of topics) {
        const mappedValues = [...values].flatMap((value) => {
          // If we have a subscription to the unmapped topic, include that, otherwise include
          // the mapped topics.
          const mapped = this.#mapping.get(value);
          if (subscribedTopics.has(value)) {
            return [value, ...(mapped ?? [])];
          } else if (mapped) {
            return mapped;
          } else {
            return value;
          }
        });
        mappedTopics.set(id, new Set(mappedValues));
      }
      return mappedTopics;
    },
  );

  #aliasTopics = memoizeWeak((topics: Topic[]): Topic[] => {
    return topics.flatMap((topic) => {
      const mappings = this.#mapping.get(topic.name);
      if (mappings) {
        return [
          topic,
          ...mappings.map((name) => ({
            ...topic,
            name,
            aliasedFromName: topic.name,
          })),
        ];
      } else {
        return topic;
      }
    });
  });

  #aliasTopicStats = memoizeWeak((stats: Map<string, TopicStats>): Map<string, TopicStats> => {
    const mappedStats = new Map<string, TopicStats>();

    for (const [topic, stat] of stats) {
      mappedStats.set(topic, stat);
      const mappings = this.#mapping.get(topic);
      if (mappings) {
        for (const mappedTopic of mappings) {
          mappedStats.set(mappedTopic, stat);
        }
      }
    }

    return mappedStats;
  });
}

// Inverts a mapping, used to reverse map incoming subscriptions to subscriptions we pass
// through to the wrapped player.
function invertAliasMap(aliasMap: Im<TopicAliasMap>): Im<TopicAliasMap> {
  const inverted: TopicAliasMap = new Map();
  for (const [key, values] of aliasMap.entries()) {
    for (const value of values) {
      const newValues = inverted.get(value) ?? [];
      newValues.push(key);
      inverted.set(value, newValues);
    }
  }
  return inverted;
}
