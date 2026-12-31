// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// SPDX-FileCopyrightText: Copyright (C) 2025 Takayuki Honda <takayuki.honda@tier4.jp>
// SPDX-License-Identifier: MPL-2.0

import { hasVariables, MessagePath, parseMessagePath } from "@digitalis/message-path";
import { variablesWithFrames } from "@digitalis/suite-base/components/FrameTransforms/store";
import { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";
import { simpleGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/simpleGetMessagePathDataItems";
import { fillInGlobalVariablesInPath } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import { toError } from "@digitalis/suite-base/util/toError";

import type { PieChartState, PieChartAction } from "../types";
import { toPieValues } from "./toPieValues";

/** Variables are not supported, but frames are */
const withFrames = (path: MessagePath, { transforms }: PieChartState): MessagePath =>
  fillInGlobalVariablesInPath(path, variablesWithFrames({}, transforms));

export function stateReducer(state: PieChartState, action: PieChartAction): PieChartState {
  switch (action.type) {
    case "frame": {
      if (state.pathParseError != undefined) {
        return { ...state, latestMessage: action.messages.at(-1), error: undefined };
      }
      let latestMatchingQueriedData = state.latestMatchingQueriedData;
      let latestMessage = state.latestMessage;
      let error = state.error;

      if (state.parsedPath) {
        state.topicArgs.addFrame(
          action.messages,
          state.latestMessage ? [state.latestMessage.receiveTime] : [],
        );
        const hasFilter = state.parsedPath.messagePath.some((part) => part.type === "filter");
        const filledInPath = withFrames(state.parsedPath, state);
        for (const message of action.messages) {
          if (message.topic !== state.parsedPath.topicName) {
            continue;
          }

          const items = simpleGetMessagePathDataItems(message, filledInPath, state.topicArgs);
          // A filter that doesn't match this message selects nothing: keep the last match
          if (hasFilter && items.length === 0) {
            continue;
          }
          try {
            latestMatchingQueriedData = toPieValues(items);
            latestMessage = message;
            error = undefined;
          } catch (err) {
            // Don't keep drawing an older message's slices next to this message's error
            latestMatchingQueriedData = undefined;
            latestMessage = message;
            error = err instanceof Error ? err : new Error("Unknown error processing message data");
          }
        }
      }

      return { ...state, latestMessage, latestMatchingQueriedData, error };
    }
    case "path": {
      let newPath: MessagePath | undefined;
      let pathParseError: string | undefined;
      let error: Error | undefined;

      try {
        newPath = parseMessagePath(action.path);
        if (newPath && hasVariables(newPath)) {
          pathParseError = "Message paths using variables are not currently supported";
        }
      } catch (err: unknown) {
        error = toError(err);
        newPath = undefined;
      }

      // Values of argument fields the new path still reads are kept
      const topicArgs = state.topicArgs;
      topicArgs.setPaths([newPath]);
      let latestMatchingQueriedData: Float32Array | undefined;
      if (newPath && pathParseError == undefined && state.latestMessage) {
        try {
          const items = simpleGetMessagePathDataItems(
            state.latestMessage,
            withFrames(newPath, state),
            topicArgs,
          );
          const filteredOut =
            items.length === 0 && newPath.messagePath.some((part) => part.type === "filter");
          latestMatchingQueriedData = filteredOut ? undefined : toPieValues(items);
        } catch (err: unknown) {
          error = toError(err);
        }
      }

      return {
        ...state,
        path: action.path,
        parsedPath: newPath,
        topicArgs,
        latestMatchingQueriedData,
        error,
        pathParseError,
      };
    }
    // Reads the latest message again
    case "transforms":
      return state.transforms === action.transforms
        ? state
        : stateReducer(
            { ...state, transforms: action.transforms },
            { type: "path", path: state.path },
          );
    case "seek":
      return {
        ...state,
        topicArgs: TopicArgIndex.forPaths([state.parsedPath]),
        latestMessage: undefined,
        latestMatchingQueriedData: undefined,
        error: undefined,
      };
    default:
      return state;
  }
}
