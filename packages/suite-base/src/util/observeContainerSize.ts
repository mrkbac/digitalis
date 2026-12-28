// SPDX-License-Identifier: MPL-2.0

import type { DockviewApi } from "dockview-react";

type SizedApi = Pick<DockviewApi, "width" | "height" | "layout">;

function layOut(element: HTMLElement, api: SizedApi, width: number, height: number): void {
  // Hidden tabs must keep their split sizes until they become visible again.
  if (!element.isConnected || !element.offsetParent) {
    return;
  }
  if (width === api.width && height === api.height) {
    return;
  }
  api.layout(width, height);
}

/** Lay out right now, for a layout that is about to get panels: without a size they start tiny. */
export function layOutToContainer(element: HTMLElement, api: SizedApi): void {
  layOut(element, api, element.clientWidth, element.clientHeight);
}

/** Lay out before paint; Dockview's automatic resizing adds a frame at every nested Tab layout. */
export function observeContainerSize(element: HTMLElement, api: SizedApi): () => void {
  const Observer = element.ownerDocument.defaultView?.ResizeObserver ?? ResizeObserver;
  const observer = new Observer(([entry]) => {
    if (entry) {
      const { width, height } = entry.contentRect;
      layOut(element, api, Math.round(width), Math.round(height));
    }
  });
  observer.observe(element);
  return () => {
    observer.disconnect();
  };
}
