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

/**
 * The calibration topic for `imageTopic`: the one whose namespace contains the image topic, preferring
 * the deepest namespace. `/cam/front/camera_info` matches `/cam/front/image_raw/compressed`, while
 * `/cam/rear/camera_info` and a root-level `/camera_info` don't.
 */
export function findCalibrationTopic(
  imageTopic: string,
  calibrationTopics: readonly string[],
): string | undefined {
  let best: string | undefined;
  let bestNamespaceLength = 0;
  for (const topic of calibrationTopics) {
    const namespace = getTopicMatchPrefix(topic);
    if (
      namespace != undefined &&
      namespace.length > bestNamespaceLength &&
      imageTopic.startsWith(namespace)
    ) {
      best = topic;
      bestNamespaceLength = namespace.length;
    }
  }
  return best;
}

/**
 * The calibration topic to use after the image topic changes to `imageTopic`.
 * - No image topic before: pick the matching calibration.
 * - The user chose no calibration: keep none.
 * - The previous calibration was the previous camera's: switch to the new camera's, or none.
 * - The previous calibration was picked by hand for a non-matching image: keep it unless the new
 *   image has a match.
 */
export function nextCalibrationTopic({
  imageTopic,
  prevImageTopic,
  prevCalibrationTopic,
  calibrationTopics,
}: {
  imageTopic: string;
  prevImageTopic: string | undefined;
  prevCalibrationTopic: string | undefined;
  calibrationTopics: readonly string[];
}): string | undefined {
  const match = findCalibrationTopic(imageTopic, calibrationTopics);
  if (prevImageTopic == undefined) {
    return match ?? prevCalibrationTopic;
  }
  if (prevCalibrationTopic == undefined) {
    return undefined;
  }
  const prevWasPaired = findCalibrationTopic(prevImageTopic, [prevCalibrationTopic]) != undefined;
  return match ?? (prevWasPaired ? undefined : prevCalibrationTopic);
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
