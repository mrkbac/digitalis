// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const EDITOR = "vscode-webview://1234";
const postMessage = vi.fn();
const originalOpen = vi.fn(() => null);

const click = (html: string, onClick?: (event: Event) => void) => {
  document.body.innerHTML = html;
  const element = document.querySelector("b")!;
  element.addEventListener("click", onClick ?? (() => {}));
  return element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
};

describe("links handed to VS Code", () => {
  beforeAll(async () => {
    vi.stubGlobal("parent", { postMessage });
    const { href, origin } = window.location;
    vi.stubGlobal("location", { href, origin, ancestorOrigins: [EDITOR] });
    window.open = originalOpen;
    // A plain script, not a module TypeScript knows
    const script: string = "./links.js";
    await import(script);
  });

  beforeEach(() => {
    postMessage.mockClear();
    originalOpen.mockClear();
  });

  it.each([`target="_blank"`, ""])("opens a link to a website: %s", (target) => {
    expect(click(`<a ${target} href="https://example.com/a?b=c#d"><b>Link</b></a>`)).toBe(false);
    const openLink = "https://example.com/a?b=c#d";
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ openLink }, EDITOR);
  });

  it.each([
    ["a link that stays in the app", `<a target="_blank" href="#a"><b>Link</b></a>`],
    ["a file made by the app", `<a target="_blank" href="blob:abc"><b>Link</b></a>`],
    ["a download", `<a target="_blank" download href="/recordings/x/a.mcap"><b>Link</b></a>`],
    ["a recording's address", `<a target="_blank" href="/recordings/x/a.mcap"><b>Link</b></a>`],
    [
      "text that is being edited",
      `<p contenteditable="true"><a target="_blank" href="https://example.com"><b>Link</b></a></p>`,
    ],
    ["no link", `<b>Text</b>`],
  ])("leaves alone %s", (_name, html) => {
    click(html);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("leaves a click that the app handled", () => {
    click(`<a target="_blank" href="https://example.com"><b>Link</b></a>`, (event) => {
      event.preventDefault();
    });
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("opens what the app opens in a new window, but not its popups", () => {
    window.open("https://example.com/a", "_blank", "noopener");
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(
      { openLink: "https://example.com/a" },
      EDITOR,
    );
    expect(originalOpen).not.toHaveBeenCalled();
    window.open(`${window.location.origin}/`, "_blank", "noopener");
    expect(postMessage).toHaveBeenLastCalledWith(
      { openLink: "https://digitalis.marko.im/" },
      EDITOR,
    );
    postMessage.mockClear();
    window.open("https://example.com/a", "login", "popup,width=520");
    window.open("", "_blank");
    expect(postMessage).not.toHaveBeenCalled();
    expect(originalOpen).toHaveBeenCalledTimes(2);
  });
});
