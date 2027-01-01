// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  MessagePathPart,
  MessagePathStructureItem,
  MessagePathStructureItemMessage,
} from "@digitalis/message-path/src/types";
import { MessageEvent, SubscribePayload, Topic } from "@digitalis/suite-base/players/types";
import { TextFieldProps } from "@digitalis/suite-base/ui";

import { MessageAndData } from "./useCachedGetMessagePathDataItems";

export type Options = {
  historySize?: number;
  samplingRequest?: SubscribePayload["samplingRequest"];
};

export type ReducedValue = {
  // Matched message (events) oldest message first
  matches: MessageAndData[];

  // The latest set of message events recevied to addMessages
  messageEvents: readonly Readonly<MessageEvent>[];

  // The path used to match these messages.
  path: string;
};

export type MessagePathsForStructureArgs = {
  validTypes?: readonly string[];
  noMultiSlices?: boolean;
  messagePath?: readonly MessagePathPart[];
};

export type MessagePathsForStructure = {
  path: string;
  terminatingStructureItem: MessagePathStructureItem;
}[];

export type MessagePathInputBaseProps = {
  /** Allow per-message modifiers like `.@abs` */
  supportsMathModifiers?: boolean;
  /** Allow a time-series modifier like `.@derivative`, see `MessagePath.modifier` */
  supportsStreamModifiers?: boolean;
  /** Accept a plain number like `1.5` too, e.g. for a reference line */
  supportsNumbers?: boolean;
  /** Keep the cursor behind a picked completion, where more is to be typed, e.g. `> 80` */
  keepsFocusOnSelect?: boolean;
  /** Text that is not a path but fine too, e.g. a time: no completions, no error */
  isOtherText?: boolean;
  path: string; // A path of the form `/topic.some_field[:]{id==42}.x`
  index?: number; // Optional index field which gets passed to `onChange` (so you don't have to create anonymous functions)
  onChange: (value: string, index?: number) => void;
  /** Only suggest paths from these topics in autocomplete. */
  validTopics?: readonly string[];
  validTypes?: readonly string[]; // Valid types, like "message", "array", or "primitive", or a ROS primitive like "float64"
  noMultiSlices?: boolean; // Don't suggest slices with multiple values `[:]`, only single values like `[0]`.
  placeholder?: string;
  disabled?: boolean;
  disableAutocomplete?: boolean; // Treat this as a normal input, with no autocomplete.
  readOnly?: boolean;
  prioritizedDatatype?: string;
  variant?: TextFieldProps["variant"];
};

export type StructureTraversalResult = {
  valid: boolean;
  msgPathPart?: MessagePathPart;
  structureItem?: MessagePathStructureItem;
};

export type StructureAllItemsByPathProps = {
  noMultiSlices?: boolean;
  validTypes?: readonly string[];
  messagePathStructuresForDataype: Record<string, MessagePathStructureItemMessage>;
  topics: readonly Topic[];
};
