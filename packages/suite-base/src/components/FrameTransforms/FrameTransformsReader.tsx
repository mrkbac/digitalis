// SPDX-License-Identifier: MPL-2.0

import { useEffect, useMemo } from "react";

import { useShallowMemo } from "@digitalis/hooks";
import { Immutable, MessageEvent } from "@digitalis/suite";
import {
  useMessagePipeline,
  useMessagePipelineGetter,
  useMessagePipelineSubscribe,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectPlayerCapabilities,
  selectPlayerId,
  selectSortedTopics,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { useSubscribeMessageRange } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { readTransformRange } from "@digitalis/suite-base/panels/ThreeDeeRender/transformHistoryReads";
import { isTransformSchema } from "@digitalis/suite-base/panels/TransformTree/transforms";
import { isRecordingSource } from "@digitalis/suite-base/players/constants";

import { FrameTransformTree } from "./FrameTransformTree";
import { frameTransformsStore } from "./store";

const SUBSCRIBER_ID = "frame-transforms";

let nextVersion = 1;

/** The paths that use the transforms are evaluated again */
function publish(tree: FrameTransformTree): void {
  frameTransformsStore.setState({
    transforms: { find: tree.find, version: nextVersion++ },
    frames: tree.frames(),
  });
}

/** Reads all transforms of a recording once, or keeps those that a live source sends */
export default function FrameTransformsReader(): null {
  const playerId = useMessagePipeline(selectPlayerId);
  const isRecording = isRecordingSource(useMessagePipeline(selectPlayerCapabilities));
  const sortedTopics = useMessagePipeline(selectSortedTopics);
  const topics = useShallowMemo(
    useMemo(
      () =>
        sortedTopics
          .filter(({ schemaName }) => isTransformSchema(schemaName))
          .map(({ name }) => name),
      [sortedTopics],
    ),
  );
  const subscribeRange = useSubscribeMessageRange();
  const getPipeline = useMessagePipelineGetter();
  const subscribePipeline = useMessagePipelineSubscribe();

  useEffect(() => {
    const tree = new FrameTransformTree({ isComplete: isRecording });
    const forget = () => {
      frameTransformsStore.setState({ transforms: undefined, frames: [] });
    };
    if (isRecording) {
      const abort = new AbortController();
      void readTransformRange({
        subscribeRange,
        topics: topics.map((topic) => ({ topic })),
        onBatch: (batch) => {
          tree.add(batch);
        },
        signal: abort.signal,
      }).then((isRead) => {
        // Without all of them, older transforms would stand in for those not read
        if (isRead && !abort.signal.aborted) {
          publish(tree);
        }
      });
      return () => {
        abort.abort();
        forget();
      };
    }

    let last: Immutable<MessageEvent[]> | undefined;
    const addFrame = () => {
      const events = getPipeline().messageEventsBySubscriberId.get(SUBSCRIBER_ID);
      if (events && events !== last) {
        last = events;
        tree.add(events);
        // Paths start over with each version, so only if one of them lacked a transform
        if (tree.hasFoundMissing()) {
          publish(tree);
        } else if (tree.frames().length !== frameTransformsStore.getState().frames.length) {
          frameTransformsStore.setState({ frames: tree.frames() });
        }
      }
    };
    const unsubscribe = subscribePipeline(addFrame);
    getPipeline().setSubscriptions(
      SUBSCRIBER_ID,
      topics.map((topic) => ({ topic, preloadType: "partial" })),
    );
    addFrame();
    publish(tree);
    return () => {
      unsubscribe();
      getPipeline().setSubscriptions(SUBSCRIBER_ID, []);
      forget();
    };
  }, [getPipeline, isRecording, playerId, subscribePipeline, subscribeRange, topics]);

  return null;
}
