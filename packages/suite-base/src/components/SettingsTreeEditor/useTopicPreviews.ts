// SPDX-License-Identifier: MPL-2.0

import { useEffect, useState } from "react";

import { useOptionalMessagePipelineGetter } from "@digitalis/suite-base/components/MessagePipeline";

export type TopicPreviews = {
  /** Messages per second, for a recording only */
  rates: ReadonlyMap<string, number>;
  /** Topics that get a still frame, so their rows keep room for it while it loads */
  imageTopics: ReadonlySet<string>;
  /** Still frames of image topics as data URLs, for a recording only */
  thumbnails: ReadonlyMap<string, string>;
};

const NO_PREVIEWS: TopicPreviews = {
  rates: new Map(),
  imageTopics: new Set(),
  thumbnails: new Map(),
};

/**
 * Rates and still frames of a topic picker's topics, read while its list is open. Frames load one
 * topic at a time, so a long list doesn't start many reads at once.
 */
export function useTopicPreviews({
  topics,
  isOpen,
}: {
  topics: readonly string[];
  isOpen: boolean;
}): TopicPreviews {
  const getPipeline = useOptionalMessagePipelineGetter();
  const [previews, setPreviews] = useState(NO_PREVIEWS);
  // Settings rebuild the options on every update: only a different set of topics reloads
  const topicsKey = topics.join("\n");

  useEffect(() => {
    if (!isOpen || !getPipeline) {
      return;
    }
    const source = getPipeline();
    let cancelled = false;
    // A function, so checks after each await see a cleanup that ran meanwhile
    const isCancelled = () => cancelled;
    void (async () => {
      // Image decoding is loaded with the first open list, not with the app
      const { hasThumbnail, loadTopicThumbnail, recordingTopicRates } = await import(
        "./topicPreviews"
      );
      if (isCancelled()) {
        return;
      }
      const imageTopics = new Set(
        topicsKey.split("\n").filter((topic) => hasThumbnail(source, topic)),
      );
      setPreviews({ rates: recordingTopicRates(source), imageTopics, thumbnails: new Map() });
      for (const topic of imageTopics) {
        const thumbnail = await loadTopicThumbnail(source, topic);
        if (isCancelled()) {
          return;
        }
        if (thumbnail != undefined) {
          setPreviews((prev) => ({
            ...prev,
            thumbnails: new Map(prev.thumbnails).set(topic, thumbnail),
          }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getPipeline, isOpen, topicsKey]);

  return previews;
}
