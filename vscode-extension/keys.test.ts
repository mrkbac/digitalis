// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const postMessage = vi.fn();

const press = (key: string, options: KeyboardEventInit = {}) => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true, ...options }));
  vi.runAllTimers();
};

describe("keys handed to VS Code", () => {
  beforeAll(async () => {
    vi.stubGlobal("parent", { postMessage });
    // A plain script, not a module TypeScript knows
    const script: string = "./keys.js";
    await import(script);
  });

  beforeEach(() => {
    vi.useFakeTimers();
    postMessage.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<[string, KeyboardEventInit]>([
    ["p", { ctrlKey: true }],
    ["w", { metaKey: true }],
    ["F1", {}],
    ["z", { altKey: true }],
  ])("sends a shortcut the app doesn't use: %s %o", (key, options) => {
    press(key, options);
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(
      { unusedKey: expect.objectContaining({ key, ...options }) },
      "*",
    );
  });

  it.each<[string, KeyboardEventInit]>([
    ["p", {}],
    ["Escape", {}],
    ["c", { ctrlKey: true }],
    ["Z", { metaKey: true, shiftKey: true }],
    ["@", { ctrlKey: true, altKey: true, modifierAltGraph: true }],
  ])("keeps typing and editing in the app: %s %o", (key, options) => {
    press(key, options);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("keeps a shortcut that the app used, even in a later listener", () => {
    const use = (event: Event) => {
      event.preventDefault();
    };
    window.addEventListener("keydown", use);
    press("k", { ctrlKey: true });
    window.removeEventListener("keydown", use);
    expect(postMessage).not.toHaveBeenCalled();
  });
});
