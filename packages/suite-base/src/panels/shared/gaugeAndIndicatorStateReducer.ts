// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";

import {
  constantPathValues,
  isConstantPath,
  MessagePath,
  parseMessagePath,
} from "@digitalis/message-path";
import { MessageEvent } from "@digitalis/suite";
import { variablesWithFrames } from "@digitalis/suite-base/components/FrameTransforms/store";
import { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";
import { simpleGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/simpleGetMessagePathDataItems";
import { fillInGlobalVariablesInPath } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import {
  GaugeAndIndicatorState,
  GaugeAndIndicatorAction,
} from "@digitalis/suite-base/panels/shared/types";
import { toError } from "@digitalis/suite-base/util/toError";

export function getSingleDataItem(results: unknown[]): unknown {
  if (results.length <= 1) {
    return results[0];
  }
  throw new Error("Message path produced multiple results");
}

const variablesOf = ({ globalVariables, transforms }: GaugeAndIndicatorState) =>
  variablesWithFrames(globalVariables ?? {}, transforms);

function handleFrameActionState({
  messages,
  state,
}: {
  messages: readonly MessageEvent[];
  state: GaugeAndIndicatorState;
}): GaugeAndIndicatorState {
  if (!state.parsedPath) {
    return { ...state, error: undefined };
  }
  if (isConstantPath(state.parsedPath)) {
    return state;
  }
  const filledInPath = fillInGlobalVariablesInPath(state.parsedPath, variablesOf(state));
  state.topicArgs.addFrame(messages, state.latestMessage ? [state.latestMessage.receiveTime] : []);
  return readMessages(state, messages, filledInPath);
}

function readMessages(
  state: GaugeAndIndicatorState,
  messages: readonly MessageEvent[],
  filledInPath: MessagePath,
): GaugeAndIndicatorState {
  let messageWithoutValue = state.messageWithoutValue;
  let latestMatchingQueriedData = state.latestMatchingQueriedData;
  let latestMessage = state.latestMessage;
  const frameValues: { value: unknown; receiveTime: Time }[] = [];
  for (const message of messages) {
    if (message.topic !== filledInPath.topicName) {
      continue;
    }

    const data = getSingleDataItem(
      simpleGetMessagePathDataItems(message, filledInPath, state.topicArgs),
    );
    if (data != undefined) {
      latestMatchingQueriedData = data;
      latestMessage = message;
      messageWithoutValue = undefined;
      frameValues.push({ value: data, receiveTime: message.receiveTime });
    } else {
      messageWithoutValue = message;
    }
  }

  return {
    ...state,
    latestMessage,
    latestMatchingQueriedData,
    messageWithoutValue,
    // The same frame again, e.g. for a changed color scheme, brings nothing new
    frame:
      frameValues.length === 0 || messages === state.frame?.messages
        ? state.frame
        : { messages, values: frameValues },
    error: undefined,
  };
}

function handlePathActionStateWithGlobalVars({
  path,
  state,
}: {
  path: string;
  state: GaugeAndIndicatorState;
}): GaugeAndIndicatorState {
  const newPath = parseMessagePath(path);
  // Empty or half-typed paths don't parse; show nothing instead of a TypeError
  if (newPath == undefined) {
    return {
      ...state,
      error: undefined,
      latestMatchingQueriedData: undefined,
      parsedPath: undefined,
      path,
    };
  }
  // Keep the raw path: `$variables` are filled in per evaluation so later variable changes apply.
  state.topicArgs.setPaths([newPath]);
  return {
    ...state,
    ...evaluateLatestMessage(state, newPath),
    parsedPath: newPath,
    path,
  };
}

/** Re-reads the value from the last received message, if it needs one, with the current variables. */
function evaluateLatestMessage(
  state: GaugeAndIndicatorState,
  parsedPath: MessagePath | undefined,
): Pick<GaugeAndIndicatorState, "error" | "latestMatchingQueriedData"> {
  const isConstant = parsedPath != undefined && isConstantPath(parsedPath);
  if (!parsedPath || (!state.latestMessage && !isConstant)) {
    return { error: undefined, latestMatchingQueriedData: undefined };
  }
  try {
    const filledInPath = fillInGlobalVariablesInPath(parsedPath, variablesOf(state));
    return {
      error: undefined,
      latestMatchingQueriedData: getSingleDataItem(
        state.latestMessage && !isConstant
          ? simpleGetMessagePathDataItems(state.latestMessage, filledInPath, state.topicArgs)
          : constantPathValues(filledInPath),
      ),
    };
  } catch (err: unknown) {
    return { error: toError(err), latestMatchingQueriedData: undefined };
  }
}

export function initialState({ path }: { path: string }): GaugeAndIndicatorState {
  const parsedPath = parseMessagePath(path);
  return {
    globalVariables: undefined,
    transforms: undefined,
    path,
    parsedPath,
    topicArgs: TopicArgIndex.forPaths([parsedPath]),
    latestMessage: undefined,
    latestMatchingQueriedData: undefined,
    error: undefined,
  };
}

export function stateReducer(
  state: GaugeAndIndicatorState,
  action: GaugeAndIndicatorAction,
): GaugeAndIndicatorState {
  try {
    switch (action.type) {
      case "frame": {
        return handleFrameActionState({ state, messages: action.messages });
      }
      case "path": {
        return handlePathActionStateWithGlobalVars({ state, path: action.path });
      }
      case "seek": {
        const next: GaugeAndIndicatorState = {
          ...state,
          topicArgs: TopicArgIndex.forPaths([state.parsedPath]),
          latestMessage: undefined,
          messageWithoutValue: undefined,
        };
        return { ...next, ...evaluateLatestMessage(next, state.parsedPath) };
      }
      case "transforms": {
        const { parsedPath, messageWithoutValue } = state;
        let next: GaugeAndIndicatorState = { ...state, transforms: action.transforms };
        next = { ...next, ...evaluateLatestMessage(next, parsedPath) };
        return parsedPath && messageWithoutValue
          ? readMessages(
              next,
              [messageWithoutValue],
              fillInGlobalVariablesInPath(parsedPath, variablesOf(next)),
            )
          : next;
      }
      case "updateGlobalVariables": {
        const next = { ...state, globalVariables: action.globalVariables };
        return { ...next, ...evaluateLatestMessage(next, state.parsedPath) };
      }
    }
  } catch (error) {
    return {
      ...state,
      latestMatchingQueriedData: undefined,
      error: toError(error),
    };
  }
}
