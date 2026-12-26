// SPDX-License-Identifier: MPL-2.0

import type { RawImage } from "@foxglove/schemas";

import type { Image as RosImage } from "../../ros";

/** A pixel's value as the image holds it, before the panel's color settings. */
export type PixelValue =
  | { type: "color"; r: number; g: number; b: number }
  | {
      type: "number";
      value: number;
      encoding: string;
      /** Only for images that are known to be depth */
      unit?: "mm" | "m";
    };

/** The value of a one-channel image, or undefined for encodings that hold colors. */
export function readNumberPixel(
  image: RosImage | RawImage,
  x: number,
  y: number,
): Extract<PixelValue, { type: "number" }> | undefined {
  const { encoding, step, data } = image;
  const isLittleEndian = !("is_bigendian" in image && image.is_bigendian);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const row = y * step;
  switch (encoding) {
    case "mono8":
    case "8UC1":
      return { type: "number", encoding, value: view.getUint8(row + x) };
    case "mono16":
    case "16UC1":
      return { type: "number", encoding, value: view.getUint16(row + x * 2, isLittleEndian) };
    case "32FC1":
      return { type: "number", encoding, value: view.getFloat32(row + x * 4, isLittleEndian) };
    default:
      return undefined;
  }
}

let pixelContext: CanvasRenderingContext2D | undefined;

/** The color of a decoded image's pixel. */
export function readColorPixel(
  image: ImageBitmap | ImageData,
  x: number,
  y: number,
): Extract<PixelValue, { type: "color" }> | undefined {
  let data: Uint8ClampedArray;
  let offset = 0;
  if (image instanceof ImageData) {
    data = image.data;
    offset = (y * image.width + x) * 4;
  } else {
    if (!pixelContext) {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      pixelContext = canvas.getContext("2d", { willReadFrequently: true }) ?? undefined;
      if (!pixelContext) {
        return undefined;
      }
      // Replace the previous pixel, also where the image is transparent
      pixelContext.globalCompositeOperation = "copy";
    }
    pixelContext.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
    data = pixelContext.getImageData(0, 0, 1, 1).data;
  }
  return { type: "color", r: data[offset]!, g: data[offset + 1]!, b: data[offset + 2]! };
}
