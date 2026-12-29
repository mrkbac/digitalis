// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Time } from "@foxglove/rostime";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";

import { useLatest } from "@digitalis/hooks";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectPlayerCapabilities,
  selectPlayerId,
  selectTopicStatsOrEmpty,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { useTopicPublishFrequencies } from "@digitalis/suite-base/hooks/useTopicPublishFrequences";
import { isRecordingSource } from "@digitalis/suite-base/players/constants";
import { LIVE_RATE_WINDOW_MS } from "@digitalis/suite-base/util/LiveTopicRates";

const EM_DASH = "\u2014";
const ageFormat = new Intl.RelativeTimeFormat("en", { style: "narrow" });

type StatSample = {
  time: Time;
  count: number;
  frequency: undefined | number;
};

/**
 * Encapsulates logic for directly updating topic stats DOM elements, bypassing
 * react for performance. To use this component mount it directly under your component
 * containing topics you want to update. Tag each topic stat field with data-topic
 * and data-topic-stat attributes.
 *
 * @property interval - the interval, in frames, between updates.
 */
export function DirectTopicStatsUpdater({
  interval = 1,
}: {
  interval?: number;
}): React.JSX.Element {
  const topicStats = useMessagePipeline(selectTopicStatsOrEmpty);
  const playerCapabilities = useMessagePipeline(selectPlayerCapabilities);
  const playerId = useMessagePipeline(selectPlayerId);

  const latestStats = useLatest(topicStats);
  const updateCount = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const samplesByTopic = useRef<Record<string, StatSample>>({});

  const frequenciesByTopic = useTopicPublishFrequencies();
  const latestFrequenciesByTopic = useLatest(frequenciesByTopic);

  const playerIsStaticSource = useMemo(
    () => isRecordingSource(playerCapabilities),
    [playerCapabilities],
  );
  const latestIsStaticSource = useLatest(playerIsStaticSource);

  const updateStats = useCallback(() => {
    if (!rootRef.current) {
      return;
    }

    rootRef.current.parentElement?.querySelectorAll("[data-topic]").forEach((field) => {
      if (!(field instanceof HTMLElement) || !field.dataset.topic) {
        return;
      }

      const topic = field.dataset.topic;
      const stat = latestStats.current.get(topic);
      if (field.dataset.topicStat === "count") {
        setText(field, stat ? stat.numMessages.toLocaleString() : EM_DASH);
      }

      if (field.dataset.topicStat === "frequency") {
        const frequency = latestFrequenciesByTopic.current[topic];
        setText(
          field,
          frequency != undefined
            ? `${frequency.toFixed(2)} Hz`
            : // A topic sent only now and then has no rate: say how old its last message is
              (formatAge(stat?.lastReceivedMs) ?? EM_DASH),
        );
        // A live rate of 0 means the publisher went quiet
        const stale = !latestIsStaticSource.current && frequency === 0;
        field.dataset.stale = String(stale);
        field.title = stale ? "No messages recently" : "";
      }
    });
  }, [latestFrequenciesByTopic, latestIsStaticSource, latestStats]);

  // Update when "data-topic" nodes are added, or rows are reused for another topic, to support
  // virtualized lists and filtering.
  useEffect(() => {
    if (!rootRef.current?.parentElement) {
      return;
    }
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "attributes") {
          updateStats();
          return;
        }
        for (const node of mutation.addedNodes) {
          // updateStats() triggers mutations of text nodes, so only update if HTMLElements are added to avoid infinite loops
          if (node instanceof HTMLElement && node.querySelector("[data-topic]")) {
            updateStats();
            return;
          }
        }
      }
    });
    observer.observe(rootRef.current.parentElement, {
      attributeFilter: ["data-topic"],
      childList: true,
      subtree: true,
    });
    return () => {
      observer.disconnect();
    };
  }, [updateStats]);

  useEffect(() => {
    if (updateCount.current++ % interval === 0) {
      updateStats();
    }
  }, [updateStats, interval, topicStats, playerIsStaticSource]);

  // Repaint right away when a topic goes stale or recovers, even if nothing else changed
  const staleTopics = useRef("");
  useEffect(() => {
    const stale = Object.keys(frequenciesByTopic)
      .filter((topic) => frequenciesByTopic[topic] === 0)
      .join("\n");
    if (stale !== staleTopics.current) {
      staleTopics.current = stale;
      updateStats();
    }
  }, [frequenciesByTopic, updateStats]);

  // Ages grow while nothing arrives
  useEffect(() => {
    if (playerIsStaticSource) {
      return;
    }
    const id = setInterval(updateStats, 1000);
    return () => {
      clearInterval(id);
    };
  }, [playerIsStaticSource, updateStats]);

  // Clear previous samples on player change.
  useEffect(() => {
    samplesByTopic.current = {};
  }, [playerId]);

  useLayoutEffect(() => {
    updateStats();
  }, [updateStats]);

  return <div ref={rootRef} style={{ display: "none" }} />;
}

const AGE_UNITS = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
  ["second", 1000],
] as const;

/** "12s ago", or undefined while more messages may still follow and give a rate */
function formatAge(receivedMs: number | undefined): string | undefined {
  const ageMs = receivedMs == undefined ? 0 : Date.now() - receivedMs;
  const unit = ageMs > LIVE_RATE_WINDOW_MS ? AGE_UNITS.find(([, ms]) => ageMs >= ms) : undefined;
  return unit ? ageFormat.format(-Math.floor(ageMs / unit[1]), unit[0]) : undefined;
}

/** Writes only a changed text: every write invalidates layout, and most stats don't change per update. */
function setText(field: HTMLElement, text: string): void {
  if (field.textContent !== text) {
    field.textContent = text;
  }
}
