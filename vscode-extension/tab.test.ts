// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { tabHtml } from "./tab";

const APP = "http://127.0.0.1:47616";
const toExtension = vi.fn();
const toApp = vi.fn();
const app = { postMessage: toApp };

const receive = (source: unknown, origin: string, data: unknown) => {
  const event = new MessageEvent("message", { origin, data });
  Object.defineProperty(event, "source", { value: source });
  window.dispatchEvent(event);
};

describe("tabHtml", () => {
  beforeAll(() => {
    vi.stubGlobal("acquireVsCodeApi", () => ({ setState: vi.fn(), postMessage: toExtension }));
    const page = new DOMParser().parseFromString(tabHtml(`${APP}/?a=1`, {}), "text/html");
    vi.spyOn(document, "querySelector").mockReturnValue({ contentWindow: app } as never);
    // oxlint-disable-next-line no-new-func, typescript/no-implied-eval -- runs the script of the page, as VS Code does
    new Function(page.querySelector("script")!.textContent)();
  });

  beforeEach(() => {
    toExtension.mockClear();
    toApp.mockClear();
  });

  it("passes the app's requests to the extension and the answers back", () => {
    receive(app, APP, { loginRequest: { id: 1, method: "readTokens" } });
    expect(toExtension).toHaveBeenCalledExactlyOnceWith({ id: 1, method: "readTokens" });
    receive(window, window.origin, { id: 1, result: "tokens" });
    expect(toApp).toHaveBeenCalledExactlyOnceWith(
      { loginAnswer: { id: 1, result: "tokens" } },
      APP,
    );
  });

  it("asks the extension to open the app's links", () => {
    receive(app, APP, { openLink: "https://example.com/a" });
    receive({}, "null", { openLink: "https://example.com/b" });
    expect(toExtension).toHaveBeenCalledExactlyOnceWith({ openLink: "https://example.com/a" });
  });

  it("ignores frames inside the app, which could make up tokens", () => {
    const frame = {};
    receive(frame, "null", { id: 1, result: "forged" });
    receive(frame, APP, { id: 1, result: "forged" });
    receive(frame, "null", { loginRequest: { id: 1, method: "readTokens" } });
    receive(app, "https://evil.example", { loginRequest: { id: 1, method: "readTokens" } });
    expect(toApp).not.toHaveBeenCalled();
    expect(toExtension).not.toHaveBeenCalled();
  });
});
