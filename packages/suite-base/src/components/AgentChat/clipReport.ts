// SPDX-License-Identifier: MPL-2.0

import { parseMessagePath } from "@lichtblick/message-path";
import { Immutable, MessageEvent } from "@lichtblick/suite";
import { simpleGetMessagePathDataItems } from "@lichtblick/suite-base/components/MessagePathSyntax/simpleGetMessagePathDataItems";
import { MessagePipelineContext } from "@lichtblick/suite-base/components/MessagePipeline";

import { compact } from "./tools";

/** Longest last value a line of the report shows. */
const MAX_VALUE_CHARS = 160;

/** Messages on a topic while a clip recorded: how many, and the last one. */
export type TopicTally = { count: number; last: Immutable<MessageEvent> };

/**
 * Counts the messages on `topics` the player delivers until `stop` is called, keeping the last
 * of each. Each tick's messages arrive once, however often the pipeline's state changes.
 */
export function tallyMessages(
  subscribe: (fn: (state: MessagePipelineContext) => void) => () => void,
  topics: ReadonlySet<string>,
): { tallies: Map<string, TopicTally>; stop: () => void } {
  const tallies = new Map<string, TopicTally>();
  let lastTick: unknown;
  const stop = subscribe((state) => {
    const messages = state.playerState.activeData?.messages;
    if (!messages || messages === lastTick) {
      return;
    }
    lastTick = messages;
    for (const event of messages) {
      if (topics.has(event.topic)) {
        tallies.set(event.topic, {
          count: (tallies.get(event.topic)?.count ?? 0) + 1,
          last: event,
        });
      }
    }
  });
  return { tallies, stop };
}

/**
 * The message paths in a panel's config: every string in it that is a message path on one of
 * `topics`. Works for any panel type without knowing where its paths live.
 * ponytail: a string that happens to equal a topic name counts too; harmless for a report.
 */
export function configPaths(config: unknown, topics: ReadonlySet<string>): string[] {
  const paths = new Set<string>();
  const visit = (value: unknown) => {
    if (typeof value === "string") {
      const topic = value.startsWith("/") ? parseMessagePath(value)?.topicName : undefined;
      if (topic != undefined && topics.has(topic)) {
        paths.add(value);
      }
    } else if (value != undefined && typeof value === "object") {
      Object.values(value).forEach(visit);
    }
  };
  visit(config);
  return [...paths];
}

/** What a path showed by the end of the clip, from the last message on its topic. */
function lastValue(path: string, last: Immutable<MessageEvent>): string {
  const parsed = parseMessagePath(path);
  let values: unknown[] = [];
  try {
    values = parsed ? simpleGetMessagePathDataItems(last, parsed) : [];
  } catch {
    // e.g. a path with a global variable: report the count without a value.
  }
  // A missing field reads as undefined.
  if (values.every((value) => value == undefined)) {
    return "the last one has no value at this path";
  }
  const text = JSON.stringify(compact(values.length === 1 ? values[0] : values)) ?? "undefined";
  return `last ${text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}…` : text}`;
}

/**
 * Per panel, whether it got messages on its paths while the clip recorded and what the last one
 * held: a model that can't see the clip can tell from it that a panel stayed empty.
 */
export function clipReport(
  panels: readonly { label: string; paths: readonly string[] }[],
  tallies: ReadonlyMap<string, TopicTally>,
): string {
  const lines = panels.map(({ label, paths }) => {
    if (paths.length === 0) {
      return `- ${label}: no message paths in its config, so nothing to check`;
    }
    const parts = paths.map((path) => {
      const topic = parseMessagePath(path)?.topicName ?? path;
      const tally = tallies.get(topic);
      return tally
        ? `${path}: ${tally.count} messages, ${lastValue(path, tally.last)}`
        : `${path}: no messages during the clip, so it showed no new data`;
    });
    return `- ${label}: ${parts.join("; ")}`;
  });
  return ["What each panel got during the clip:", ...lines].join("\n");
}
