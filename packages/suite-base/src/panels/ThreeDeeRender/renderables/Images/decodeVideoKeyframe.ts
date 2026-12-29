// SPDX-License-Identifier: MPL-2.0

import { VideoPlayer } from "@digitalis/den/video";

import type { CompressedVideo } from "./ImageTypes";
import { prepareVideoFrame } from "./decodeImage";

/**
 * Decodes a lone video keyframe into a still picture with a throwaway decoder. Undefined for any
 * other frame, and where this browser can't decode the codec.
 */
export async function decodeVideoKeyframe(
  message: CompressedVideo,
  resizeWidth: number,
): Promise<ImageBitmap | undefined> {
  const { type, data, decoderConfig: config } = prepareVideoFrame(message);
  if (type !== "key" || !config || !VideoPlayer.IsSupported()) {
    return undefined;
  }
  const support = await VideoDecoder.isConfigSupported(config).catch(() => undefined);
  if (support?.supported !== true) {
    return undefined;
  }
  let frame: VideoFrame | undefined;
  const decoder = new VideoDecoder({
    output: (decoded) => {
      frame?.close();
      frame = decoded;
    },
    error: () => {}, // flush() rejects with it
  });
  try {
    decoder.configure(config);
    decoder.decode(new EncodedVideoChunk({ type, timestamp: 0, data }));
    // Hardware decoders hold frames back; a flush brings this one out however long it takes
    await decoder.flush();
    return frame && (await createImageBitmap(frame, { resizeWidth }));
  } finally {
    frame?.close();
    if (decoder.state !== "closed") {
      decoder.close();
    }
  }
}
