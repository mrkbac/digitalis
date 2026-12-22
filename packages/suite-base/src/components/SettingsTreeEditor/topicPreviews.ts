// SPDX-License-Identifier: MPL-2.0

import { subtract, Time } from "@foxglove/rostime";
import type { RawImage } from "@foxglove/schemas";

import { imageToThumbnail, toFrame } from "@digitalis/suite-base/components/Catalog/thumbnail";
import type { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { imageKind } from "@digitalis/suite-base/panels/CameraGrid/layout";
import { decodeRawImage } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/decodeImage";
import type { Image as RosImage } from "@digitalis/suite-base/panels/ThreeDeeRender/ros";
import type { IteratorResult } from "@digitalis/suite-base/players/IterablePlayer/IIterableSource";
import { isRecordingSource } from "@digitalis/suite-base/players/constants";
import { calculateStaticItemFrequency } from "@digitalis/suite-base/util/calculateStaticItemFrequency";

/** Width of a topic's still frame in a topic picker, in pixels: twice its shown size, for HiDPI. */
const THUMBNAIL_WIDTH = 96;

/** Raw images are decoded at full size on the main thread: larger ones (past 4K) get no frame. */
const MAX_RAW_PIXELS = 3840 * 2160;

type PreviewSource = Pick<
  MessagePipelineContext,
  "playerState" | "sortedTopics" | "getBatchIterator"
>;

/**
 * Message rate of each topic of a recording, from its message count and time span. Empty for a
 * live source, whose rates only count what has been subscribed so far.
 */
export function recordingTopicRates(source: PreviewSource): ReadonlyMap<string, number> {
  const { capabilities, activeData } = source.playerState;
  const rates = new Map<string, number>();
  if (!activeData || !isRecordingSource(capabilities)) {
    return rates;
  }
  const duration: Time = subtract(activeData.endTime, activeData.startTime);
  for (const [topic, stats] of activeData.topicStats) {
    const rate = calculateStaticItemFrequency(
      stats.numMessages,
      stats.firstMessageTime,
      stats.lastMessageTime,
      duration,
    );
    if (rate != undefined) {
      rates.set(topic, rate);
    }
  }
  return rates;
}

/** A small JPEG data URL of an image message, or undefined for a schema without a still frame. */
export async function imageMessageToThumbnail(
  message: unknown,
  schemaName: string,
): Promise<string | undefined> {
  const kind = imageKind(schemaName);
  if (kind === "compressed-ros" || kind === "compressed-foxglove") {
    const frame = toFrame(message);
    // The format field is not a reliable MIME type; the browser sniffs the bytes
    return frame
      ? await imageToThumbnail(new Blob([new Uint8Array(frame.data)]), THUMBNAIL_WIDTH)
      : undefined;
  }
  if (kind === "raw-ros" || kind === "raw-foxglove") {
    const image = message as RosImage | RawImage;
    if (image.width === 0 || image.height === 0 || image.width * image.height > MAX_RAW_PIXELS) {
      return undefined;
    }
    const pixels = new Uint8ClampedArray(image.width * image.height * 4);
    decodeRawImage(image, {}, pixels);
    return await imageToThumbnail(
      new ImageData(pixels, image.width, image.height),
      THUMBNAIL_WIDTH,
    );
  }
  // A video frame needs the keyframes before it: no still frame
  return undefined;
}

/** Whether a topic of a recording has still frames: an image topic other than video. */
export function hasThumbnail(source: PreviewSource, topic: string): boolean {
  const { capabilities, activeData } = source.playerState;
  const schemaName = source.sortedTopics.find((entry) => entry.name === topic)?.schemaName;
  const kind = schemaName != undefined ? imageKind(schemaName) : undefined;
  return (
    activeData != undefined &&
    isRecordingSource(capabilities) &&
    kind != undefined &&
    kind !== "video"
  );
}

type ThumbnailLoad = {
  thumbnail: Promise<string | undefined>;
  /** The frame, once read */
  value?: string;
  /** Open pickers waiting for or showing this frame */
  consumers: number;
  isSettled: boolean;
  /** Released by every picker before its read ended: the read is being ended */
  isStopping: boolean;
  /** Ends the read; undefined before it starts, once it ended, or when there is nothing to read */
  stop?: () => void;
};

/**
 * Still frames by reader, then player and topic: reopening a picker shows them without reading
 * again. Only frames that were found stay: a topic without one is read again next time, e.g. after
 * a seek. Each compared side reads its own recording's topics through its own reader, so the same
 * topic name on one player keeps a frame per side.
 */
const thumbnailLoadsByReader = new WeakMap<
  PreviewSource["getBatchIterator"],
  Map<string, ThumbnailLoad>
>();

function thumbnailLoadsOf(source: PreviewSource): Map<string, ThumbnailLoad> {
  let loads = thumbnailLoadsByReader.get(source.getBatchIterator);
  if (!loads) {
    loads = new Map();
    thumbnailLoadsByReader.set(source.getBatchIterator, loads);
  }
  return loads;
}

function thumbnailKey(source: PreviewSource, topic: string): string {
  return `${source.playerState.playerId}\n${topic}`;
}

/** A topic's still frame if it was read already, so a reopened picker shows it right away. */
export function cachedTopicThumbnail(source: PreviewSource, topic: string): string | undefined {
  return thumbnailLoadsByReader.get(source.getBatchIterator)?.get(thumbnailKey(source, topic))
    ?.value;
}

/**
 * A still frame of an image topic in a recording: its first message from the playhead on. Undefined
 * for a live source, a topic that isn't an image, or when reading or decoding fails. Call `release`
 * when the picker no longer needs it: the last release ends a read still running.
 */
export function acquireTopicThumbnail(
  source: PreviewSource,
  topic: string,
): { thumbnail: Promise<string | undefined>; release: () => void } {
  const { playerId } = source.playerState;
  if (!hasThumbnail(source, topic)) {
    return { thumbnail: Promise.resolve(undefined), release: () => {} };
  }
  const thumbnailLoads = thumbnailLoadsOf(source);
  // Frames of a previous data source are never shown again
  for (const [otherKey, otherLoad] of thumbnailLoads) {
    if (!otherKey.startsWith(`${playerId}\n`) && otherLoad.consumers === 0) {
      thumbnailLoads.delete(otherKey);
    }
  }
  const key = thumbnailKey(source, topic);
  let load = thumbnailLoads.get(key);
  if (!load || load.isStopping) {
    load = startThumbnailLoad(source, topic, load);
    thumbnailLoads.set(key, load);
  }
  const acquired = load;
  acquired.consumers++;
  let isReleased = false;
  return {
    thumbnail: acquired.thumbnail,
    release: () => {
      if (isReleased) {
        return;
      }
      isReleased = true;
      acquired.consumers--;
      if (acquired.consumers === 0 && !acquired.isSettled) {
        // Nobody waits for this frame anymore: end the read and start over next time
        acquired.isStopping = true;
        acquired.stop?.();
      }
    },
  };
}

/**
 * Reads a topic's still frame. A read being ended may wait for its pending message (a user
 * script's topic does), so a new read starts only once the previous one has ended.
 */
function startThumbnailLoad(
  source: PreviewSource,
  topic: string,
  previous: ThumbnailLoad | undefined,
): ThumbnailLoad {
  const key = thumbnailKey(source, topic);
  const thumbnailLoads = thumbnailLoadsOf(source);
  const { activeData } = source.playerState;
  const schemaName = source.sortedTopics.find((entry) => entry.name === topic)?.schemaName;
  const load: ThumbnailLoad = {
    thumbnail: Promise.resolve(undefined),
    consumers: 0,
    isSettled: false,
    isStopping: false,
  };
  const read = async (): Promise<string | undefined> => {
    const iterator =
      activeData && schemaName != undefined && !load.isStopping
        ? source.getBatchIterator(topic, { start: activeData.currentTime })
        : undefined;
    if (!iterator || schemaName == undefined) {
      return undefined;
    }
    load.stop = () => void iterator.return?.();
    return await readThumbnail(iterator, schemaName);
  };
  load.thumbnail = previous ? previous.thumbnail.then(read) : read();
  void load.thumbnail.then((thumbnail) => {
    load.isSettled = true;
    load.value = thumbnail;
    load.stop = undefined;
    // A frame that arrived while its read was being ended is kept all the same
    load.isStopping = false;
    if (thumbnail == undefined && thumbnailLoads.get(key) === load) {
      thumbnailLoads.delete(key);
    }
  });
  return load;
}

async function readThumbnail(
  iterator: AsyncIterableIterator<Readonly<IteratorResult>>,
  schemaName: string,
): Promise<string | undefined> {
  try {
    for await (const result of iterator) {
      if (result.type === "message-event") {
        return await imageMessageToThumbnail(result.msgEvent.message, schemaName);
      }
    }
    return undefined;
  } catch {
    // A frame is only a hint: a topic that can't be read or decoded just shows none
    return undefined;
  } finally {
    await iterator.return?.();
  }
}
