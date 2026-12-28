// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useEffect, useState } from "react";

import { Theme } from "@digitalis/theme";

import { OffscreenCanvasRenderer } from "../OffscreenCanvasRenderer";
import type { ChartRendererProps } from "../types";

const useRenderer = (
  canvasDiv: HTMLDivElement | null,
  theme: Theme,
  style?: ChartRendererProps["style"],
): OffscreenCanvasRenderer | undefined => {
  const [renderer, setRenderer] = useState<OffscreenCanvasRenderer | undefined>(undefined);

  useEffect(() => {
    if (!canvasDiv) {
      return;
    }

    const clientRect = canvasDiv.getBoundingClientRect();

    const canvas = document.createElement("canvas");
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.position = "absolute";
    canvas.width = clientRect.width;
    canvas.height = clientRect.height;

    canvasDiv.appendChild(canvas);

    const offscreenCanvas = canvas.transferControlToOffscreen();
    const newRenderer = new OffscreenCanvasRenderer(offscreenCanvas, theme, style);
    setRenderer(newRenderer);

    return () => {
      canvasDiv.removeChild(canvas);
      setRenderer(undefined);
      newRenderer.destroy();
    };
  }, [canvasDiv, style, theme]);

  return renderer;
};

export default useRenderer;
