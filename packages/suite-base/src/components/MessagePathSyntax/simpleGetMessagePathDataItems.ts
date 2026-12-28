// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { MessagePath, messagePathValues } from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";
import { MessageEvent } from "@digitalis/suite-base/players/types";

import type { TopicArgIndex } from "./TopicArgIndex";

/**
 * Execute the given message path to extract item(s) from the message. Modifier arguments from
 * other topics (`.@sub(/other.data)`) are read from `topicArgs`; without it such items are dropped.
 */
export function simpleGetMessagePathDataItems(
  message: Immutable<MessageEvent>,
  filledInPath: Immutable<MessagePath>,
  topicArgs?: TopicArgIndex,
): unknown[] {
  // We don't care about messages that don't match the topic we're looking for.
  return message.topic === filledInPath.topicName
    ? messagePathValues(
        filledInPath,
        message.message,
        topicArgs?.resolverFor(filledInPath, message.receiveTime),
        message.recordedTime ?? message.receiveTime,
      )
    : [];
}
