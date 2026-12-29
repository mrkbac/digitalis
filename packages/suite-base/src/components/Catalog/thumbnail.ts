// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { isVideoKeyframe } from "@digitalis/den/video";
import {
  COMPRESSED_IMAGE_DATATYPES as FOXGLOVE_COMPRESSED_IMAGE,
  COMPRESSED_VIDEO_DATATYPES,
} from "@digitalis/suite-base/panels/ThreeDeeRender/foxglove";
import { normalizeByteArray } from "@digitalis/suite-base/panels/ThreeDeeRender/normalizeMessages";
import { COMPRESSED_IMAGE_DATATYPES as ROS_COMPRESSED_IMAGE } from "@digitalis/suite-base/panels/ThreeDeeRender/ros";

const THUMBNAIL_WIDTH = 240;

export type CompressedFrame = {
  data: Uint8Array;
  format: string;
  /** A keyframe of a video stream instead of an image file. */
  video?: boolean;
};

/** Image files or video: what previews can be made of. */
export function isPreviewSchema(name: string): boolean {
  return isCompressedImageSchema(name) || isVideoSchema(name);
}

export function isVideoSchema(name: string): boolean {
  return COMPRESSED_VIDEO_DATATYPES.has(name);
}

export function isCompressedImageSchema(name: string): boolean {
  return ROS_COMPRESSED_IMAGE.has(name) || FOXGLOVE_COMPRESSED_IMAGE.has(name);
}

/** The image in a deserialized CompressedImage message, if it has one. */
export function toFrame(message: unknown): CompressedFrame | undefined {
  const image = message as { data?: unknown; format?: string };
  const data = normalizeByteArray(image.data);
  return data.length > 0 ? { data, format: image.format ?? "" } : undefined;
}

/** The frame in a deserialized CompressedVideo message, if it is a keyframe: others need it first. */
export function toVideoFrame(message: unknown): CompressedFrame | undefined {
  const frame = toFrame(message);
  return frame && isVideoKeyframe(frame.format, frame.data) ? { ...frame, video: true } : undefined;
}

/** Scale a compressed image down to a small JPEG data URL. */
export async function renderThumbnail(frame: CompressedFrame): Promise<string> {
  if (frame.video === true) {
    const { data, format } = frame;
    // On demand: the 3D image decoders stay out of the startup bundle, which imports this file
    const { decodeVideoKeyframe } =
      await import("@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/decodeVideoKeyframe");
    const bitmap = await decodeVideoKeyframe(
      { data, format, timestamp: { sec: 0, nsec: 0 }, frame_id: "" },
      THUMBNAIL_WIDTH,
    );
    if (!bitmap) {
      throw new Error(`This browser can't decode ${format} video`);
    }
    return await bitmapToJpeg(bitmap);
  }
  // The format string is not a reliable MIME type (e.g. "rgb8; jpeg compressed bgr8"); browsers
  // sniff the actual content.
  return await imageToThumbnail(new Blob([new Uint8Array(frame.data)]), THUMBNAIL_WIDTH);
}

/** Scale an image down to a JPEG data URL `width` pixels wide. */
export async function imageToThumbnail(image: ImageBitmapSource, width: number): Promise<string> {
  const bitmap = await createImageBitmap(image, {
    resizeWidth: width,
    resizeQuality: "medium",
  });
  return await bitmapToJpeg(bitmap);
}

/** Takes over the bitmap and closes it. */
async function bitmapToJpeg(bitmap: ImageBitmap): Promise<string> {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await canvas.convertToBlob({
    type: "image/jpeg",
    quality: 0.75,
  });
  return await new Promise((resolve, reject) => {
    const fileReader = new FileReader();
    fileReader.onload = () => {
      resolve(fileReader.result as string);
    };
    fileReader.onerror = () => {
      reject(fileReader.error ?? new Error("Failed to read thumbnail"));
    };
    fileReader.readAsDataURL(blob);
  });
}
