// SPDX-License-Identifier: MPL-2.0

import { useCallback, useMemo } from "react";

import { Immutable } from "@digitalis/suite";
import {
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import { selectRecordingFiles } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline/types";
import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { RecordingFileInfo } from "@digitalis/suite-base/players/types";
import { handlesOf } from "@digitalis/suite-base/util/compareSides";

/** One of several opened files that have the same topic */
export type TopicFile = {
  /** Position among the opened files */
  index: number;
  name: string;
  /** Whether the topic is read from this file */
  isShown: boolean;
  appliesFromStart: boolean;
};

/** For each topic that several files have: those files */
export function filesByTopic(
  files: Immutable<RecordingFileInfo[]>,
): ReadonlyMap<string, readonly TopicFile[]> {
  const byTopic = new Map<string, TopicFile[]>();
  files.forEach((file, index) => {
    for (const topic of new Set(file.channels.map((channel) => channel.topic))) {
      const entry: TopicFile = {
        index,
        name: file.name ?? `${index + 1}`,
        isShown: file.hiddenTopics?.includes(topic) !== true,
        appliesFromStart: file.appliesFromStart === true,
      };
      const others = byTopic.get(topic);
      if (others) {
        others.push(entry);
      } else {
        byTopic.set(topic, [entry]);
      }
    }
  });
  return new Map([...byTopic].filter(([, entries]) => entries.length > 1));
}

/** The hidden topics of every file after `topic` is read from the files in `shown` only */
export function withTopicFiles(
  files: Immutable<RecordingFileInfo[]>,
  topic: string,
  shown: ReadonlySet<number>,
): string[][] {
  return files.map((file, index) => {
    const others = (file.hiddenTopics ?? []).filter((name) => name !== topic);
    const isHidden = file.channels.some((c) => c.topic === topic) && !shown.has(index);
    return isHidden ? [...others, topic] : others;
  });
}

const selectIsCompared = (ctx: MessagePipelineContext) =>
  ctx.playerState.activeData?.compareSides != undefined;

const NO_FILES: ReadonlyMap<string, readonly TopicFile[]> = new Map();

/** The files of each topic that the user can choose between; empty when there is no choice */
export function useTopicFiles(): ReadonlyMap<string, readonly TopicFile[]> {
  const files = useMessagePipeline(selectRecordingFiles);
  const isCompared = useMessagePipeline(selectIsCompared);
  const { selectedRecordings } = usePlayerSelection();
  const canChoose =
    !isCompared &&
    files != undefined &&
    files.length > 1 &&
    files.length === selectedRecordings?.length &&
    // Only sources that can leave topics out say which ones they left out
    files.every((file) => file.hiddenTopics != undefined);
  return useMemo(() => (canChoose ? filesByTopic(files) : NO_FILES), [canChoose, files]);
}

/** Opens the same files again at the current time, reading `topic` from the files in `shown` only */
export function useChooseTopicFiles(): (topic: string, shown: ReadonlySet<number>) => void {
  const getPipeline = useMessagePipelineGetter();
  const { selectSource, selectedSource, selectedRecordings, selectedWithCookies } =
    usePlayerSelection();
  return useCallback(
    (topic, shown) => {
      const { activeData, urlState } = getPipeline().playerState;
      if (!activeData?.recordingFiles || !selectedSource || !selectedRecordings) {
        return;
      }
      const options = {
        hiddenTopics: withTopicFiles(activeData.recordingFiles, topic, shown),
        startTime: activeData.currentTime,
      };
      if (selectedSource.type === "connection") {
        // The name a link gave the recording
        const name = urlState?.parameters?.name;
        void selectSource(selectedSource.id, {
          type: "connection",
          urls: selectedRecordings.filter((recording) => typeof recording === "string"),
          params: {
            ...(selectedWithCookies === true && { includeCredentials: "true" }),
            ...(typeof name === "string" && { name }),
          },
          ...options,
        });
        return;
      }
      // With a handle for every file the choice is kept in recents, so also over a reload
      const handles = handlesOf(selectedRecordings);
      void selectSource(
        selectedSource.id,
        handles
          ? { type: "file", handles, ...options }
          : { type: "file", files: [...selectedRecordings], ...options },
      );
    },
    [getPipeline, selectSource, selectedRecordings, selectedSource, selectedWithCookies],
  );
}
