// SPDX-License-Identifier: MPL-2.0

import { Immutable, MessageEvent } from "@digitalis/suite";
import type { PartialMessage } from "@digitalis/suite-base/panels/ThreeDeeRender/SceneExtension";
import { WorkerImageDecoder } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/WorkerImageDecoder";
import { isCompressedDepthFormat } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/decodeCompressedDepth";
import { decodeCompressedImageToBitmap } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/decodeImage";
import { decodeVideoKeyframe } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/decodeVideoKeyframe";
import {
  normalizeCompressedImage,
  normalizeCompressedVideo,
  normalizeRawImage,
  normalizeRosImage,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/imageNormalizers";

import * as foxglove from "../../panels/ThreeDeeRender/foxglove";
import {
  COMPRESSED_IMAGE_SCHEMAS,
  RAW_IMAGE_SCHEMAS,
  THUMBNAIL_WIDTH,
  VIDEO_SCHEMAS,
} from "./scrubPreview";

/**
 * Decode an image message into a thumbnail. Imported with import() by useScrubPreview: the 3D
 * image decoders pull in three (~270 KB), which must stay out of the startup bundle.
 */
export async function decodeThumbnail(
  { schemaName, message }: Immutable<MessageEvent>,
  workerRef: { current: WorkerImageDecoder | undefined },
): Promise<ImageBitmap | undefined> {
  const getWorker = () => (workerRef.current ??= new WorkerImageDecoder());
  const resizeWidth = Math.round(THUMBNAIL_WIDTH * window.devicePixelRatio);
  if (COMPRESSED_IMAGE_SCHEMAS.has(schemaName)) {
    const image = normalizeCompressedImage(
      message as PartialMessage<{ format: string; data: Uint8Array }>,
    );
    if (isCompressedDepthFormat(image.format)) {
      return await createImageBitmap(await getWorker().decode(image, {}), { resizeWidth });
    }
    return await decodeCompressedImageToBitmap(image, resizeWidth);
  }
  if (RAW_IMAGE_SCHEMAS.has(schemaName)) {
    const image = foxglove.RAW_IMAGE_DATATYPES.has(schemaName)
      ? normalizeRawImage(message as Parameters<typeof normalizeRawImage>[0])
      : normalizeRosImage(message as Parameters<typeof normalizeRosImage>[0]);
    const imageData = await getWorker().decode(image, {});
    return await createImageBitmap(imageData, { resizeWidth });
  }
  if (VIDEO_SCHEMAS.has(schemaName)) {
    return await decodeVideoKeyframe(
      normalizeCompressedVideo(message as PartialMessage<never>),
      resizeWidth,
    );
  }
  return undefined;
}
