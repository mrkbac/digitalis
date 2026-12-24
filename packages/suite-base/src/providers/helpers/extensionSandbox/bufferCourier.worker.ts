// SPDX-License-Identifier: MPL-2.0

import type { CourierRequest } from "./bufferCourier";

// Copying megabytes into every frame that shows them takes long: do it here, off the app's thread.
const ports = new Map<number, MessagePort>();
const held = new Map<number, ArrayBuffer>();

self.onmessage = ({ data }: MessageEvent<CourierRequest>) => {
  switch (data.type) {
    case "open":
      ports.set(data.frame, data.port);
      break;
    case "close":
      ports.get(data.frame)?.close();
      ports.delete(data.frame);
      break;
    case "hold":
      held.set(data.id, data.buffer);
      break;
    case "send": {
      // Copying here and transferring the copy brings it over almost twice as fast as cloning does
      const buffer = held.get(data.id)?.slice(0);
      if (buffer) {
        ports.get(data.frame)?.postMessage({ id: data.id, buffer }, [buffer]);
      }
      break;
    }
    case "drop":
      held.delete(data.id);
      break;
  }
};
