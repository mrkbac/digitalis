// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";

import { downloadFiles } from "@lichtblick/suite-base/util/download";

export type ImageOrientation = {
  rotation: number;
  flipHorizontal: boolean;
  flipVertical: boolean;
};

/**
 * Renders a decoded image at full resolution in the panel's orientation as a PNG. An ImageBitmap
 * is drawn before the first await, so the caller may close it once this returns its promise.
 */
export async function orientedImageToPng(
  image: ImageBitmap | ImageData,
  { rotation, flipHorizontal, flipVertical }: ImageOrientation,
): Promise<Blob> {
  // drawImage takes a bitmap; putImageData would ignore the transform
  const bitmap = image instanceof ImageData ? await createImageBitmap(image) : image;
  const sideways = rotation === 90 || rotation === 270;
  const canvas = document.createElement("canvas");
  canvas.width = sideways ? bitmap.height : bitmap.width;
  canvas.height = sideways ? bitmap.width : bitmap.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to create a 2D context to export the image");
  }
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(flipHorizontal ? -1 : 1, flipVertical ? -1 : 1);
  ctx.rotate((rotation / 180) * Math.PI);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error(`Failed to create an image from ${canvas.width}x${canvas.height} canvas`));
      }
    }, "image/png");
  });
}

/** `topic-sec-nsec`; leading slashes dropped so the browser doesn't turn them into `_`. */
export function imageFileName(topic: string, stamp: Time): string {
  return `${topic.replace(/^\/+/, "")}-${stamp.sec}-${stamp.nsec}`;
}

export async function downloadPng(png: Promise<Blob>, fileName: string): Promise<void> {
  downloadFiles([{ blob: await png, fileName }]);
}

/**
 * Copies a PNG to the clipboard. Takes the promise, not the blob: Safari only allows the write
 * while the click is still being handled, before the image has finished encoding.
 */
export async function copyPng(png: Promise<Blob>): Promise<void> {
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}
