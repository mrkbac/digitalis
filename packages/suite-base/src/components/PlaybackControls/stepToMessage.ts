// SPDX-License-Identifier: MPL-2.0

import { type Time, add, compare, isLessThan, subtract, toMillis } from "@foxglove/rostime";

import { Immutable } from "@digitalis/suite";
import { clampTimeToCut } from "@digitalis/suite-base/components/ExportRecordingDialog/trimStore";
import type { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import type { NavigationReads } from "@digitalis/suite-base/components/TopicList/topicNavigationReads";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { Player, PlayerStateActiveData } from "@digitalis/suite-base/players/types";
import type { BroadcastMessageEvent } from "@digitalis/suite-base/util/broadcast/types";

import { findStepTarget } from "./findStepTarget";

/**
 * Up to this far, a step forward plays the messages in between, so panels that build on them
 * (video, transforms) get every one. Farther, it seeks: that reads each topic's latest message only.
 */
const MAX_PLAY_THROUGH_MS = 1000;
/** How long the next step waits for the playhead to arrive */
const ARRIVAL_TIMEOUT_MS = 5000;

export type StepControls = {
  play: Player["playUntil"];
  pause: NonNullable<Player["pausePlayback"]>;
  seek: NonNullable<Player["seekPlayback"]>;
  postBroadcast: (event: BroadcastMessageEvent) => void;
  getPipeline: () => MessagePipelineContext;
  /** Calls back on every new player state; returns the unsubscribe function */
  subscribePipeline: (listener: () => void) => () => void;
  getCut: () => Parameters<typeof clampTimeToCut>[1];
};

/** Presses made while a step is under way, which run after it. The user going elsewhere ends them. */
export type Presses = {
  abort: AbortController;
  playerId: string;
  count: number;
  /** Where the last step went; undefined before the first one */
  arrivedAt?: Time;
  done: Promise<void>;
};

/** Resolves once the player's state passes `check`, `signal` aborts, or it takes too long */
async function waitFor(
  { getPipeline, subscribePipeline }: StepControls,
  signal: AbortSignal,
  check: (data: Immutable<PlayerStateActiveData>) => boolean,
): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  const onUpdate = () => {
    const data = getPipeline().playerState.activeData;
    if (!data || check(data)) {
      resolve();
    }
  };
  const onAbort = () => {
    resolve();
  };
  const unsubscribe = subscribePipeline(onUpdate);
  const timeout = setTimeout(resolve, ARRIVAL_TIMEOUT_MS);
  signal.addEventListener("abort", onAbort);
  onUpdate();
  await promise;
  signal.removeEventListener("abort", onAbort);
  clearTimeout(timeout);
  unsubscribe();
}

async function findTarget(
  { getPipeline, getCut }: StepControls,
  signal: AbortSignal,
  topic: string,
  direction: "forward" | "backward",
): Promise<Time | undefined> {
  const { playerState, getInspectionIterator, getBatchIterator, getMessageAtTime } = getPipeline();
  const { activeData, capabilities } = playerState;
  if (!activeData) {
    return undefined;
  }
  const liveHistory = capabilities.includes(PLAYER_CAPABILITIES.liveHistory);
  const reads: NavigationReads = {
    iterateTimes: (name, range) =>
      getInspectionIterator?.([name], range) ??
      getBatchIterator(name, { ...range, liveHistory, includeUndelivered: liveHistory }),
    getMessageAtTime,
    hasIndexedBackfill: capabilities.includes(PLAYER_CAPABILITIES.indexedBackfill),
    isRecorded: (name) => getInspectionIterator?.([name]) != undefined,
  };
  const target = await findStepTarget({
    reads,
    signal,
    topic,
    from: activeData.currentTime,
    direction,
    start: activeData.startTime,
    end: activeData.endTime,
    stats: activeData.topicStats.get(topic),
  });
  // A cut limits playback: the message outside it isn't there to step to
  return target && compare(clampTimeToCut(target, getCut()), target) === 0 ? target : undefined;
}

/** Runs one of `presses`: moves the playhead to the next or previous message on `topic`. */
export async function stepToMessage(
  controls: StepControls,
  topic: string,
  direction: "forward" | "backward",
  presses: Presses,
): Promise<void> {
  const { play, pause, seek, postBroadcast, getPipeline, subscribePipeline } = controls;
  const { abort } = presses;
  const { signal } = abort;

  const { activeData: before, capabilities } = getPipeline().playerState;
  const isLiveHistory = capabilities.includes(PLAYER_CAPABILITIES.liveHistory);
  if (before?.isPlaying === true && presses.arrivedAt == undefined) {
    // With nowhere to go, playback just goes on, as while following live data
    if (
      (isLiveHistory &&
        direction === "forward" &&
        !isLessThan(before.currentTime, before.endTime)) ||
      !(await findTarget(controls, signal, topic, direction)) ||
      signal.aborted
    ) {
      return;
    }
    pause();
    postBroadcast({ type: "pause", time: before.currentTime });
    // The playhead still moves until the player has stopped
    await waitFor(controls, signal, (data) => !data.isPlaying);
  }

  const from = presses.arrivedAt ?? getPipeline().playerState.activeData?.currentTime;
  if (!from) {
    return;
  }
  // The user going elsewhere (or opening another recording) wins over the steps left
  const hasMoved = () => {
    const { playerId, activeData } = getPipeline().playerState;
    return (
      playerId !== presses.playerId ||
      !activeData ||
      activeData.isPlaying ||
      compare(activeData.currentTime, from) !== 0
    );
  };
  if (hasMoved()) {
    abort.abort();
    return;
  }
  const unsubscribe = subscribePipeline(() => {
    if (hasMoved()) {
      abort.abort();
    }
  });
  let target: Time | undefined;
  try {
    target = await findTarget(controls, signal, topic, direction);
  } finally {
    unsubscribe();
  }
  const activeData = getPipeline().playerState.activeData;
  if (!target || !activeData || signal.aborted) {
    return;
  }

  if (isLiveHistory && compare(target, activeData.endTime) === 0) {
    // A live player takes a seek to the end shown for "go to the newest", past this message
    target = add(target, { sec: 0, nsec: 1 });
  }
  const plays =
    play != undefined &&
    direction === "forward" &&
    toMillis(subtract(target, from)) <= MAX_PLAY_THROUGH_MS;
  if (plays) {
    play(target);
    postBroadcast({ type: "playUntil", time: target });
  } else {
    seek(target);
    postBroadcast({ type: "seek", time: target });
  }
  await waitFor(
    controls,
    signal,
    (data) => compare(data.currentTime, from) !== 0 && !(plays && data.isPlaying),
  );
  // The next step finds that the user moved if the playhead isn't there
  presses.arrivedAt = target;
}
