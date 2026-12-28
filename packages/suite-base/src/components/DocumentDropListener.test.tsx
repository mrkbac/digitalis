/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { SnackbarProvider } from "notistack";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Mock } from "vitest";

import DocumentDropListener from "@digitalis/suite-base/components/DocumentDropListener";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

const roots: Root[] = [];

function createTestRoot(element: HTMLElement): Root {
  const root = createRoot(element);
  roots.push(root);
  return root;
}

// A dialog still fading out would set state after the test environment is gone
afterEach(() => {
  for (const root of roots.splice(0)) {
    root.unmount();
  }
});

describe("<DocumentDropListener>", () => {
  let wrapper: HTMLDivElement;
  let windowDragoverHandler: typeof vi.fn;

  beforeEach(() => {
    windowDragoverHandler = vi.fn();
    window.addEventListener("dragover", windowDragoverHandler);

    wrapper = document.createElement("div");
    document.body.appendChild(wrapper);

    const root = createTestRoot(wrapper);
    // act flushes the effect that registers the document listeners
    act(() => {
      root.render(
        <div>
          <SnackbarProvider>
            <ThemeProvider isDark={false}>
              <DocumentDropListener allowedExtensions={[]} />
            </ThemeProvider>
          </SnackbarProvider>
        </div>,
      );
    });

    (console.error as Mock).mockClear();
  });

  it("allows the event to bubble if the dataTransfer has no files", async () => {
    // The event should bubble up from the document to the window
    act(() => {
      document.dispatchEvent(new CustomEvent("dragover", { bubbles: true, cancelable: true }));
    });
    expect(windowDragoverHandler).toHaveBeenCalled();
  });

  it("prevents the event from bubbling if the dataTransfer contains Files", async () => {
    // DragEvent is not defined in jsdom at the moment, so simulate one using a MouseEvent
    const event = new MouseEvent("dragover", {
      bubbles: true,
      cancelable: true,
    });
    (event as any).dataTransfer = {
      types: ["Files"],
    };
    document.dispatchEvent(event); // The event should NOT bubble up from the document to the window

    expect(windowDragoverHandler).not.toHaveBeenCalled();
  });

  it("cancels a file drop synchronously so the browser does not also open/download it", () => {
    const event = new MouseEvent("drop", { bubbles: true, cancelable: true });
    (event as any).dataTransfer = { types: ["Files"], items: [] };
    document.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  afterEach(() => {
    wrapper.remove();
    window.removeEventListener("dragover", windowDragoverHandler);
  });
});

describe("<DocumentDropListener> enhanced functionality", () => {
  it("should render without crashing with enhanced features", () => {
    const onDrop = vi.fn();

    const wrapper = document.createElement("div");
    document.body.appendChild(wrapper);

    expect(() => {
      const root = createTestRoot(wrapper);
      root.render(
        <div>
          <SnackbarProvider>
            <ThemeProvider isDark={false}>
              <DocumentDropListener
                allowedExtensions={[".json", ".foxe", ".mcap"]}
                onDrop={onDrop}
              />
            </ThemeProvider>
          </SnackbarProvider>
        </div>,
      );
    }).not.toThrow();

    wrapper.remove();
  });
});

describe("<DocumentDropListener> onDrop useCallback", () => {
  let wrapper: HTMLDivElement;
  let onDropSpy: Mock;

  beforeEach(() => {
    onDropSpy = vi.fn();
    wrapper = document.createElement("div");
    document.body.appendChild(wrapper);
  });

  afterEach(() => {
    wrapper.remove();
    vi.clearAllMocks();
  });

  it("should not call onDrop when no dataTransfer is present", async () => {
    // Given
    const root = createTestRoot(wrapper);
    root.render(
      <SnackbarProvider>
        <ThemeProvider isDark={false}>
          <DocumentDropListener allowedExtensions={[".json"]} onDrop={onDropSpy} />
        </ThemeProvider>
      </SnackbarProvider>,
    );

    // When - drop event without dataTransfer
    const dropEvent = new MouseEvent("drop", { bubbles: true, cancelable: true });

    await act(async () => {
      document.dispatchEvent(dropEvent);
    });

    // Then
    expect(onDropSpy).not.toHaveBeenCalled();
  });

  it("should not call onDrop when no allowedExtensions are provided", async () => {
    // Given
    const root = createTestRoot(wrapper);
    root.render(
      <SnackbarProvider>
        <ThemeProvider isDark={false}>
          <DocumentDropListener onDrop={onDropSpy} />
        </ThemeProvider>
      </SnackbarProvider>,
    );

    // When - drop event with dataTransfer but no allowed extensions
    const dropEvent = new MouseEvent("drop", { bubbles: true, cancelable: true });
    (dropEvent as any).dataTransfer = {
      types: ["Files"],
      items: [
        {
          getAsFile: () => new File(["content"], "test.json", { type: "application/json" }),
          webkitGetAsEntry: () => ({ isFile: true }),
        },
      ],
    };

    await act(async () => {
      document.dispatchEvent(dropEvent);
    });

    // Then
    expect(onDropSpy).not.toHaveBeenCalled();
  });
});
