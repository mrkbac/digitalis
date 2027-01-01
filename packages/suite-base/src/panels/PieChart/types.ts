// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// SPDX-FileCopyrightText: Copyright (C) 2024-2025 Yukihiro Saito <yukky.saito@gmail.com>
// SPDX-FileCopyrightText: Copyright (C) 2025 Takayuki Honda <takayuki.honda@tier4.jp>
// SPDX-License-Identifier: MPL-2.0

import { FrameTransforms, MessagePath } from "@digitalis/message-path";
import { MessageEvent } from "@digitalis/suite";
import { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";

export type PieChartConfig = {
  path: string;
  title: string;
} & {
  [key in `legend${number}`]?: string;
};

export type PieChartState = {
  path: string;
  parsedPath: MessagePath | undefined;
  latestMessage: MessageEvent | undefined;
  /** Newer than `latestMessage`, but without a value: maybe its transform is not known yet */
  messageWithoutValue?: MessageEvent;
  latestMatchingQueriedData: Float32Array | undefined;
  error: Error | undefined;
  pathParseError: string | undefined;
  /** For `.@in("map")`, see useFrameTransforms */
  transforms: FrameTransforms | undefined;
  /** Values of other topics' fields the path reads as modifier arguments */
  topicArgs: TopicArgIndex;
};

export type PieChartAction =
  | { type: "frame"; messages: readonly MessageEvent[] }
  | { type: "path"; path: string }
  | { type: "seek" }
  | { type: "transforms"; transforms: FrameTransforms | undefined };

export type PieChartDatum = {
  name: string;
  value: number;
  color: string;
};
