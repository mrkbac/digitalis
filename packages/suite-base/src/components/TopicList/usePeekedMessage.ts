// SPDX-License-Identifier: MPL-2.0

import { areEqual } from "@foxglove/rostime";
import { useEffect, useId, useState } from "react";

import Logger from "@digitalis/log";
import { Immutable, MessageEvent } from "@digitalis/suite";
import {
  MessagePipelineContext,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import { decodeThumbnail } from "@digitalis/suite-base/components/PlaybackControls/decodeThumbnail";
import {
  previewableTopics,
  readPreviewFrame,
} from "@digitalis/suite-base/components/PlaybackControls/scrubPreview";
import type { WorkerImageDecoder } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/WorkerImageDecoder";
import { isRecordingSource } from "@digitalis/suite-base/players/constants";

const log = Logger.getLogger(__filename);

/** Often enough to follow, slow enough to read */
const UPDATE_INTERVAL_MS = 200;

/** After this long without a message, the card shows and says so */
const WAIT_LIMIT_MS = 600;

export type PeekedMessage = {
  /** The first read still runs, e.g. of a recording on a slow server */
  isLoading: boolean;
  /** Undefined when the topic has no message up to the current time */
  event: Immutable<MessageEvent> | undefined;
  picture: ImageBitmap | undefined;
};

const NO_MESSAGE: PeekedMessage = { isLoading: false, event: undefined, picture: undefined };

/**
 * The topic's message at the current time, kept up to date. Undefined until the first one, or until
 * it took too long. A recording is read on the side, as a subscription makes it
 * load the current moment again for all panels. Only a topic that can't be read that way, such as a
 * user script's, is subscribed there too.
 */
export function usePeekedMessage(
  topicName: string,
  pictureWidth: number,
): PeekedMessage | undefined {
  const subscriberId = useId();
  const getPipeline = useMessagePipelineGetter();
  const [peeked, setPeeked] = useState<PeekedMessage>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // A function, as TypeScript takes the property for constant across an await
    const isClosed = () => signal.aborted;
    const { playerState, sortedTopics, setSubscriptions } = getPipeline();
    let isSubscribed = false;
    const subscribe = () => {
      isSubscribed = true;
      setSubscriptions(subscriberId, [{ topic: topicName, preloadType: "partial" }]);
    };
    const isPicture =
      previewableTopics(sortedTopics.filter(({ name }) => name === topicName)).length > 0;
    const worker: { current: WorkerImageDecoder | undefined } = { current: undefined };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: PeekedMessage | undefined;
    let lastTime: unknown;
    let isLoading = true;

    const update = async () => {
      const pipeline = getPipeline();
      const event = isSubscribed
        ? pipeline.getLastMessages(subscriberId)[0]
        : await readMessage(pipeline, { topicName, signal });
      if (isClosed()) {
        return;
      }
      if (!event && !isSubscribed && pipeline.getInspectionIterator?.([topicName]) == undefined) {
        subscribe();
      }
      // Each read of a recording makes a new object of the same message
      const isSame =
        event && last?.event
          ? areEqual(event.receiveTime, last.event.receiveTime) &&
            (event === last.event || !isSubscribed)
          : event === last?.event;
      if (isSame) {
        return;
      }
      const picture =
        event && isPicture
          ? await readPicture(event).catch((error: unknown) => {
              // Its other values still show
              log.debug("No picture of this message", error);
              return undefined;
            })
          : undefined;
      if (isClosed()) {
        picture?.close();
        return;
      }
      // Between two keyframes of a live video, the last picture stays
      last = { isLoading: false, event, picture: picture ?? (event && last?.picture) };
      setPeeked(last);
    };

    const readPicture = async (event: Immutable<MessageEvent>) => {
      const frame = await readPreviewFrame(event, getPipeline().getBatchIterator, signal);
      return frame && (await decodeThumbnail(frame, worker, pictureWidth));
    };

    const run = async () => {
      const { currentTime } = getPipeline().playerState.activeData ?? {};
      const start = performance.now();
      if (isSubscribed || currentTime !== lastTime) {
        lastTime = currentTime;
        try {
          await update();
          isLoading = false;
          if (!isClosed()) {
            setPeeked((current) => (current?.isLoading === true ? NO_MESSAGE : current));
          }
        } catch (error) {
          // Try again, also while the time stands still
          lastTime = undefined;
          if (!isClosed()) {
            log.debug("Can't read the current message of a topic", error);
          }
        }
      }
      if (!isClosed()) {
        // Messages that take long to read or decode leave most of the time to the panels
        const delay = Math.max(UPDATE_INTERVAL_MS, 4 * (performance.now() - start));
        timer = setTimeout(() => void run(), delay);
      }
    };

    if (!isRecordingSource(playerState.capabilities)) {
      subscribe();
    }
    const waitTimer = setTimeout(() => {
      setPeeked((current) => current ?? { ...NO_MESSAGE, isLoading });
    }, WAIT_LIMIT_MS);
    void run();
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(waitTimer);
      worker.current?.terminate();
      if (isSubscribed) {
        setSubscriptions(subscriberId, []);
      }
    };
  }, [getPipeline, pictureWidth, subscriberId, topicName]);

  return peeked;
}

async function readMessage(
  pipeline: MessagePipelineContext,
  { topicName, signal }: { topicName: string; signal: AbortSignal },
): Promise<Immutable<MessageEvent> | undefined> {
  const currentTime = pipeline.playerState.activeData?.currentTime;
  return currentTime && (await pipeline.getMessageAtTime(topicName, currentTime, signal));
}
