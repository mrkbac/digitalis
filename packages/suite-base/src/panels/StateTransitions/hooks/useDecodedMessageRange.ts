// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { type RefObject, useEffect, useMemo, useRef, useState } from "react";

import { useLatest } from "@digitalis/hooks";
import { parseMessagePath } from "@digitalis/message-path";
import { useFrameTransforms } from "@digitalis/suite-base/components/FrameTransforms/store";
import { PathSampleColumns } from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";
import { useTopicArgRanges } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgRanges";
import { useCachedGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import { useSubscribeMessageRange } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { EarlierWindows } from "@digitalis/suite-base/components/PanelExtensionAdapter/EarlierWindows";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";
import { MAX_SAMPLES_PER_PATH } from "@digitalis/suite-base/panels/StateTransitions/constants";

/** Decoded samples of each path over the whole recording, oldest first. */
export type PathSamplesByPath = Readonly<Record<string, PathSampleColumns>>;

const FLUSH_INTERVAL_MS = 250;

type TopicRequest = { paths: string[]; key: string };

const NO_PATHS: readonly string[] = [];

/**
 * Loads `pathStrings` over the whole recording. Each batch is decoded as it arrives and only the
 * decoded samples are kept, compactly and thinned past MAX_SAMPLES_PER_PATH, so memory doesn't
 * depend on message size or recording length and a flush never re-reads earlier batches.
 *
 * A topic is reloaded when the paths reading it change (or, for paths using `$variables`, when
 * global variables change, or when a path gains or loses a condition), since the messages
 * themselves are not kept.
 */
export function useDecodedMessageRange(
  topics: readonly string[],
  pathStrings: readonly string[],
  /** Paths whose exact value changes are kept for condition matches (see trackChanges). */
  changesPaths: readonly string[] = NO_PATHS,
  /** Paths whose every match is kept when they match several values (see keepItems). */
  itemsPaths: readonly string[] = NO_PATHS,
  /** Set to the paths that are read to the end; the others may still get earlier and later samples. */
  loadedPathsRef?: RefObject<Set<string>>,
): PathSamplesByPath[] {
  const subscribeMessageRange = useSubscribeMessageRange();
  const changesPathsRef = useLatest(changesPaths);
  const itemsPathsRef = useLatest(itemsPaths);
  const decodeRef = useLatest(useCachedGetMessagePathDataItems(pathStrings));
  const pathsRef = useLatest(pathStrings);
  const { globalVariables } = useGlobalVariables();
  const transformsVersion = useFrameTransforms(pathStrings)?.version;
  // Other topics' fields used as modifier arguments: their topics are read first
  const { ranges: topicArgRanges } = useTopicArgRanges(pathStrings, subscribeMessageRange);
  // Per path, how often the other topics it reads were read: a path reads again when they are
  const readVersions =
    JSON.stringify(
      Object.fromEntries(
        pathStrings.map((path) => [path, topicArgRanges.readVersion(parseMessagePath(path))]),
      ),
    ) ?? "{}";

  const requestByTopic = useMemo(() => {
    const pathsByTopic = new Map<string, Set<string>>();
    // Topics with a path waiting for other topics' values
    const waiting = new Set<string>();
    for (const path of pathStrings) {
      const parsed = parseMessagePath(path);
      const topic = parsed?.topicName;
      if (topic != undefined && topics.includes(topic)) {
        pathsByTopic.set(topic, (pathsByTopic.get(topic) ?? new Set()).add(path));
        if (!topicArgRanges.isRead(parsed)) {
          waiting.add(topic);
        }
      }
    }
    const versions = JSON.parse(readVersions) as Record<string, string>;
    const result = new Map<string, TopicRequest>();
    for (const [topic, pathSet] of pathsByTopic) {
      if (waiting.has(topic)) {
        continue;
      }
      const paths = [...pathSet].sort();
      const variables = paths.some((path) => path.includes("$"))
        ? JSON.stringify(globalVariables)
        : "";
      const transforms = paths.some((path) => path.includes("@in("))
        ? transformsVersion
        : undefined;
      // A path that gains a condition reloads, so its exact changes are kept from the start.
      const tracked = paths.filter((path) => changesPaths.includes(path));
      // Likewise a path that starts keeping its matches.
      const kept = paths.filter((path) => itemsPaths.includes(path));
      // Read again once another topic it pairs with is read again
      const argsVersion = paths.map((path) => versions[path]);
      result.set(topic, {
        paths,
        key: JSON.stringify([paths, variables, tracked, kept, argsVersion, transforms]) ?? "",
      });
    }
    return result;
  }, [
    changesPaths,
    globalVariables,
    itemsPaths,
    pathStrings,
    readVersions,
    topicArgRanges,
    topics,
    transformsVersion,
  ]);

  const [samplesByPath, setSamplesByPath] = useState<PathSamplesByPath>({});
  // Mutated in place while loading; published as a new outer object on each flush.
  const accRef = useRef<Record<string, PathSampleColumns>>({});
  const flushRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Never replace .current, only mutate: the unmount cleanup captures it at mount.
  const subsRef = useRef(new Map<string, TopicRequest & { cancel: () => void }>());

  useEffect(() => {
    const subs = subsRef.current;
    const acc = accRef.current;
    const publish = () => {
      setSamplesByPath({ ...acc });
    };

    let removed = false;
    for (const [topic, sub] of subs) {
      if (requestByTopic.get(topic)?.key !== sub.key) {
        sub.cancel();
        subs.delete(topic);
        for (const path of sub.paths) {
          delete acc[path];
          loadedPathsRef?.current.delete(path);
        }
        removed = true;
      }
    }

    for (const [topic, request] of requestByTopic) {
      if (subs.has(topic)) {
        continue;
      }
      let cancelled = false;
      const cancel = subscribeMessageRange({
        topic,
        playheadFirst: true,
        onNewRangeIterator: async (batchIterator) => {
          // A new iterator replaces the topic's data (e.g. an edited user script).
          for (const path of request.paths) {
            acc[path] = new PathSampleColumns(MAX_SAMPLES_PER_PATH);
            loadedPathsRef?.current.delete(path);
          }
          publish();
          // History before what `acc` has (read around the playhead first) is collected per window
          // and put in front once its window ends.
          const earlier = new EarlierWindows<Record<string, PathSampleColumns>>(
            () => ({}),
            (samples) => {
              for (const path of request.paths) {
                const before = samples[path];
                const after = acc[path];
                if (before && after) {
                  acc[path] = PathSampleColumns.concat(before, after);
                }
              }
            },
          );
          const done = await earlier.read(
            batchIterator,
            // The resolver can already be the next render's, before this effect cancels us.
            () => cancelled || request.paths.some((path) => !pathsRef.current.includes(path)),
            (batch, earlierInto) => {
              const into = earlierInto ?? acc;
              for (const path of request.paths) {
                const out = (into[path] ??= new PathSampleColumns(MAX_SAMPLES_PER_PATH));
                if (changesPathsRef.current.includes(path)) {
                  out.trackChanges();
                }
                if (itemsPathsRef.current.includes(path)) {
                  out.keepItems();
                }
                for (const message of batch) {
                  const queriedData = decodeRef.current(path, message, topicArgRanges.index);
                  if (queriedData) {
                    out.pushMessage(message, queriedData);
                  }
                }
              }
              // Group batches arriving in quick succession into one update.
              flushRef.current ??= setTimeout(() => {
                flushRef.current = undefined;
                publish();
              }, FLUSH_INTERVAL_MS);
            },
          );
          if (done) {
            for (const path of request.paths) {
              loadedPathsRef?.current.add(path);
            }
            publish();
          }
        },
      });
      subs.set(topic, {
        ...request,
        cancel: () => {
          cancelled = true;
          cancel();
        },
      });
    }

    if (removed) {
      publish();
    }
  }, [
    changesPathsRef,
    decodeRef,
    itemsPathsRef,
    loadedPathsRef,
    pathsRef,
    requestByTopic,
    subscribeMessageRange,
    topicArgRanges,
  ]);

  // Clean up all subscriptions on unmount.
  useEffect(() => {
    const subs = subsRef.current;
    const flush = flushRef;
    return () => {
      clearTimeout(flush.current);
      flush.current = undefined;
      for (const { cancel } of subs.values()) {
        cancel();
      }
      subs.clear();
    };
  }, []);

  return useMemo(() => [samplesByPath], [samplesByPath]);
}
