// SPDX-License-Identifier: MPL-2.0

import { useEffect } from "react";
import { createStore, useStore } from "zustand";

import type { FrameTransforms } from "@digitalis/message-path";
import type { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";

// Paths with `.@in("map")` need the transforms of the data source. One reader for all panels keeps
// them, see FrameTransformsReader, and only while such a path is shown. Not in a context, because
// panels like the gauge have a React root of their own.

type FrameTransformsState = {
  /** How many readers of paths need the transforms now */
  users: number;
  /** Undefined until they are read */
  transforms: FrameTransforms | undefined;
  /** All frames there are transforms for */
  frames: readonly string[];
};

const NO_FRAMES: readonly string[] = [];

export const frameTransformsStore = createStore<FrameTransformsState>(() => ({
  users: 0,
  transforms: undefined,
  frames: NO_FRAMES,
}));

/** Whether `path` has `.in("map")`, which needs the transforms */
export const usesFrames = (path: string): boolean => /\bin\(/.test(path);

/** The transforms for `paths`: undefined if none uses them, or until they are read */
export function useFrameTransforms(paths: readonly string[]): FrameTransforms | undefined {
  const isUser = paths.some(usesFrames);
  useEffect(() => {
    if (!isUser) {
      return;
    }
    const add = (count: number) => {
      frameTransformsStore.setState(({ users }) => ({ users: users + count }));
    };
    add(1);
    return () => {
      add(-1);
    };
  }, [isUser]);
  return useStore(frameTransformsStore, ({ transforms }) => (isUser ? transforms : undefined));
}

/** All frames there are transforms for, while a path uses them */
export function useKnownFrames(): readonly string[] {
  return useStore(frameTransformsStore, ({ frames }) => frames);
}

const TRANSFORMS = Symbol("frame transforms");

type VariablesWithFrames = GlobalVariables & { [TRANSFORMS]?: FrameTransforms };

/**
 * `variables` with the transforms that a path needs. They reach the path the same way: filled in
 * before it is evaluated, and again when they change.
 */
export function variablesWithFrames(
  variables: GlobalVariables,
  transforms: FrameTransforms | undefined,
): GlobalVariables {
  const result: VariablesWithFrames = { ...variables, [TRANSFORMS]: transforms };
  return transforms ? result : variables;
}

export function frameTransformsOf(variables: GlobalVariables): FrameTransforms | undefined {
  return (variables as VariablesWithFrames)[TRANSFORMS];
}
