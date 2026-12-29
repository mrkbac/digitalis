// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

type Host = { readTokens: () => Promise<string | undefined> };

const EDITOR = "vscode-webview://1234";
const parent = { postMessage: vi.fn() };

async function load(framedBy: string | undefined): Promise<Host | undefined> {
  vi.resetModules();
  vi.stubGlobal("parent", parent);
  vi.stubGlobal("location", { ancestorOrigins: framedBy == undefined ? [] : [framedBy] });
  // A plain script, not a module TypeScript knows
  const script: string = "./loginHost.js";
  await import(script);
  return (window as { digitalisLoginHost?: Host }).digitalisLoginHost;
}

describe("login through the extension", () => {
  afterEach(() => {
    delete (window as { digitalisLoginHost?: Host }).digitalisLoginHost;
    parent.postMessage.mockClear();
    vi.unstubAllGlobals();
  });

  it.each([undefined, "https://evil.example", "https://vscode-webview.example"])(
    "is not offered when framed by %s",
    async (origin) => {
      await expect(load(origin)).resolves.toBeUndefined();
    },
  );

  it("asks only the editor, and believes only the editor", async () => {
    const answer = (await load(EDITOR))!.readTokens();
    const [message, target] = parent.postMessage.mock.lastCall!;
    expect(target).toBe(EDITOR);
    const { id, method } = message.loginRequest;
    expect(method).toBe("readTokens");

    const reply = (origin: string, source: unknown, result: string) => {
      const event = new MessageEvent("message", { origin, data: { loginAnswer: { id, result } } });
      Object.defineProperty(event, "source", { value: source });
      window.dispatchEvent(event);
    };
    reply("https://evil.example", parent, "wrong origin");
    reply(EDITOR, window, "wrong window");
    reply(EDITOR, parent, "tokens");
    await expect(answer).resolves.toBe("tokens");
  });

  it("doesn't take answers to the page before a reload", async () => {
    const lastId = () => parent.postMessage.mock.lastCall![0].loginRequest.id;
    vi.useFakeTimers();
    void (await load(EDITOR))!.readTokens();
    const before = lastId();
    vi.advanceTimersByTime(100);
    void (await load(EDITOR))!.readTokens();
    expect(lastId()).not.toBe(before);
    vi.useRealTimers();
  });

  it("passes on what went wrong", async () => {
    const answer = (await load(EDITOR))!.readTokens();
    const { id } = parent.postMessage.mock.lastCall![0].loginRequest;
    const event = new MessageEvent("message", {
      origin: EDITOR,
      data: { loginAnswer: { id, error: "no keyring" } },
    });
    Object.defineProperty(event, "source", { value: parent });
    window.dispatchEvent(event);
    await expect(answer).rejects.toThrow("no keyring");
  });
});
