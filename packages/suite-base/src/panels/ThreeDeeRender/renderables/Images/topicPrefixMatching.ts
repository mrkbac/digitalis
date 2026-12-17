// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

const TOPIC_PREFIX_REGEX = /^.+\/(?=.)/;

/**
 * Get a prefix of the given `topic` which can be used to match against related image, calibration, or annotation topics.
 *
 * Matches everything up to the last `/` in a topic name, e.g. `getTopicMatchPrefix("/a/b/c")` returns `"/a/b/"`.
 */
export function getTopicMatchPrefix(topic: string): string | undefined {
  return TOPIC_PREFIX_REGEX.exec(topic)?.[0];
}

/** Whether a calibration in `namespace` belongs to `imageTopic`: its namespace contains the image
 *  topic, or is the image topic itself (`/cam/front/` for `/cam/front`). */
function namespaceContains(namespace: string, imageTopic: string): boolean {
  return `${imageTopic}/`.startsWith(namespace);
}

/**
 * The calibration topic for `imageTopic`, preferring the deepest shared namespace. A calibration
 * matches when its namespace contains the image topic (`/cam/front/camera_info` for
 * `/cam/front/image_raw/compressed` or `/cam/front`) or it sits in or below the image topic's
 * namespace (`/cam/info/camera_info` for `/cam/image`), unless one of `imageTopics` (another camera)
 * contains it. `/cam/rear/camera_info` and a root-level `/camera_info` don't match `/cam/front/image`.
 */
export function findCalibrationTopic(
  imageTopic: string,
  calibrationTopics: readonly string[],
  imageTopics: readonly string[] = [],
): string | undefined {
  const imageNamespace = getTopicMatchPrefix(imageTopic);
  let best: string | undefined;
  let bestDepth = 0;
  for (const topic of calibrationTopics) {
    const namespace = getTopicMatchPrefix(topic);
    const depth =
      namespace != undefined && namespaceContains(namespace, imageTopic)
        ? namespace.length
        : imageNamespace != undefined &&
            topic.startsWith(imageNamespace) &&
            !imageTopics.some(
              (other) => namespace != undefined && namespaceContains(namespace, other),
            )
          ? imageNamespace.length
          : 0;
    if (depth > bestDepth) {
      best = topic;
      bestDepth = depth;
    }
  }
  return best;
}

/**
 * The calibration topic to use after the image topic changes to `imageTopic`.
 * - No image topic before: pick the matching calibration.
 * - No calibration although the previous image had one: the user chose none, keep none.
 * - No calibration because none matched (or none was advertised yet): pick the new image's match.
 * - The previous calibration was the previous image's match: switch to the new image's, or none.
 * - The previous calibration was picked by hand: keep it unless the new image has a match.
 */
export function nextCalibrationTopic({
  imageTopic,
  prevImageTopic,
  prevCalibrationTopic,
  calibrationTopics,
  imageTopics = [],
}: {
  imageTopic: string;
  prevImageTopic: string | undefined;
  prevCalibrationTopic: string | undefined;
  calibrationTopics: readonly string[];
  /** All image topics, so a calibration under another camera's topic isn't picked. */
  imageTopics?: readonly string[];
}): string | undefined {
  const match = findCalibrationTopic(imageTopic, calibrationTopics, imageTopics);
  if (prevImageTopic == undefined) {
    return match ?? prevCalibrationTopic;
  }
  if (prevCalibrationTopic == undefined) {
    const prevMatch = findCalibrationTopic(prevImageTopic, calibrationTopics, imageTopics);
    return prevMatch != undefined ? undefined : match;
  }
  // Without `imageTopics`: an automatic pick made before another camera's image topic appeared
  // still counts as automatic, not as the user's choice.
  const wasAutomatic =
    prevCalibrationTopic === findCalibrationTopic(prevImageTopic, calibrationTopics, imageTopics) ||
    prevCalibrationTopic === findCalibrationTopic(prevImageTopic, calibrationTopics);
  return match ?? (wasAutomatic ? undefined : prevCalibrationTopic);
}

/**
 * Sort the given `array` so items for which `key(item)` matches the prefix of the given `imageTopic` are at the beginning.
 */
export function sortPrefixMatchesToFront<T>(
  array: T[],
  imageTopic: string,
  key: (item: T) => string,
): void {
  const prefix = getTopicMatchPrefix(imageTopic);
  if (prefix == undefined) {
    return;
  }
  array.sort((a, b) => {
    const matchesA = key(a).startsWith(prefix);
    const matchesB = key(b).startsWith(prefix);
    return matchesA === matchesB ? 0 : matchesA ? -1 : 1;
  });
}
