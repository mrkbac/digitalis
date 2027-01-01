// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";

import { FrameTransforms, MessagePath } from "@digitalis/message-path";
import { MessageEvent } from "@digitalis/suite";
import { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";
import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";

export type GaugeAndIndicatorState = {
  error: Error | undefined;
  globalVariables: GlobalVariables | undefined;
  latestMatchingQueriedData: unknown;
  latestMessage: MessageEvent | undefined;
  /** The last frame that had a value and all its values, in order; `latestMatchingQueriedData` is the last one */
  frame?: {
    messages: readonly MessageEvent[];
    values: readonly { value: unknown; receiveTime: Time }[];
  };
  /** Newer than `latestMessage`, but without a value: maybe its transform is not known yet */
  messageWithoutValue?: MessageEvent;
  parsedPath: MessagePath | undefined;
  path: string;
  /** For `.@in("map")`, see useFrameTransforms */
  transforms: FrameTransforms | undefined;
  /** Values of other topics' fields the path reads as modifier arguments */
  topicArgs: TopicArgIndex;
};

export type FrameAction = { type: "frame"; messages: readonly MessageEvent[] };
export type PathAction = { type: "path"; path: string };
export type SeekAction = { type: "seek" };
export type TransformsAction = { type: "transforms"; transforms: FrameTransforms | undefined };
export type UpdateGlobalVariablesAction = {
  type: "updateGlobalVariables";
  globalVariables: GlobalVariables;
};
export type GaugeAndIndicatorAction =
  | FrameAction
  | PathAction
  | SeekAction
  | TransformsAction
  | UpdateGlobalVariablesAction;

export type DeltaMarkerSeriesValue = {
  configIndex: number;
  value: number | string;
};

export type DeltaMarker = {
  xValue: number;
  seriesValues: DeltaMarkerSeriesValue[];
};

export type DeltaResult = {
  /** Absolute value, so it doesn't flip sign depending on which marker was placed first. */
  deltaX: number;
  /** Absolute difference between primary numeric values of both markers, or undefined if non-numeric/missing. */
  deltaY: number | undefined;
};

export type DeltaDisplay = {
  /** Undefined until both markers are placed. */
  deltaX: number | undefined;
  deltaY: number | undefined;
};
