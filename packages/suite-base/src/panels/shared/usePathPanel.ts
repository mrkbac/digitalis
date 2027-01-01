// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useEffect, useLayoutEffect, useState } from "react";

import { useShallowMemo } from "@digitalis/hooks";
import { isConstantPath, MessagePath, topicArgsOf } from "@digitalis/message-path";
import { Immutable, RenderState, SettingsTree } from "@digitalis/suite";
import { useFrameTransforms } from "@digitalis/suite-base/components/FrameTransforms/store";
import { BuiltinPanelExtensionContext } from "@digitalis/suite-base/components/PanelExtensionAdapter";

import { FrameAction, PathAction, SeekAction, TransformsAction } from "./types";

/**
 * Lifecycle shared by the single-path panels (Gauge, Indicator, Pie chart): saved state and title,
 * path/seek/frame dispatch, subscription, settings editor and render-done. Returns the app's color
 * scheme. `onRender` runs first on every render for panel-specific render state; keep it stable.
 */
export function usePathPanel({
  context,
  config,
  dispatch,
  parsedPath,
  actionHandler,
  nodes,
  onRender,
}: {
  context: BuiltinPanelExtensionContext;
  config: { path: string };
  dispatch: (action: FrameAction | PathAction | SeekAction | TransformsAction) => void;
  /** The path read: its topic and the other topics whose fields it uses are subscribed */
  parsedPath: MessagePath | undefined;
  actionHandler: SettingsTree["actionHandler"];
  nodes: Immutable<SettingsTree>["nodes"];
  onRender?: (renderState: Immutable<RenderState>) => void;
}): "dark" | "light" {
  // panel extensions must notify when they've completed rendering
  // onRender will setRenderDone to a done callback which we can invoke after we've rendered
  const [renderDone, setRenderDone] = useState<() => void>(() => () => {});
  // Follow the app's light/dark theme.
  const [colorScheme, setColorScheme] = useState<"dark" | "light">("dark");

  useLayoutEffect(() => {
    dispatch({ type: "path", path: config.path });
  }, [config.path, dispatch]);

  const transforms = useFrameTransforms([config.path]);
  useLayoutEffect(() => {
    dispatch({ type: "transforms", transforms });
  }, [dispatch, transforms]);

  useEffect(() => {
    context.saveState(config);
    context.setDefaultPanelTitle(config.path === "" ? undefined : config.path);
  }, [config, context]);

  useEffect(() => {
    context.onRender = (renderState, done) => {
      setRenderDone(() => done);

      onRender?.(renderState);

      if (renderState.didSeek === true) {
        dispatch({ type: "seek" });
      }

      if (renderState.currentFrame) {
        dispatch({ type: "frame", messages: renderState.currentFrame });
      }

      if (renderState.colorScheme) {
        setColorScheme(renderState.colorScheme);
      }
    };
    context.watch("currentFrame");
    context.watch("didSeek");
    context.watch("colorScheme");

    return () => {
      context.onRender = undefined;
    };
  }, [context, dispatch, onRender]);

  useEffect(() => {
    context.updatePanelSettingsEditor({ actionHandler, nodes });
  }, [context, actionHandler, nodes]);

  const topics =
    parsedPath && !isConstantPath(parsedPath)
      ? [...new Set([parsedPath.topicName, ...topicArgsOf(parsedPath).map((arg) => arg.topicName)])]
      : [];
  const memoTopics = useShallowMemo(topics);
  const readerTopic = parsedPath?.topicName;
  useEffect(() => {
    if (memoTopics.length > 0) {
      context.subscribe(
        memoTopics.map((topic) =>
          // The other topics are argument topics: a seek backfills them as of the reader
          topic === readerTopic || readerTopic == undefined
            ? { topic, preload: false }
            : { topic, preload: false, pairsWith: [readerTopic] },
        ),
      );
    }
    return () => {
      context.unsubscribeAll();
    };
  }, [context, memoTopics, readerTopic]);

  // Indicate render is complete - the effect runs after the dom is updated
  useEffect(() => {
    renderDone();
  }, [renderDone]);

  return colorScheme;
}
