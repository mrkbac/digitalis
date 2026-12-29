// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
    window.open = originalOpen;
    // A plain script, not a module TypeScript knows
    const script: string = "./links.js";
    await import(script);
  });

  beforeEach(() => {
    postMessage.mockClear();
    originalOpen.mockClear();
  });

  it.each([
    ["https://example.com/a?b=c#d", "https://example.com/a?b=c#d"],
    ["/docs/plot", "https://digitalis.marko.im/docs/plot"],
  ])("opens a link for a new window: %s", (href, openLink) => {
    expect(click(`<a target="_blank" href="${href}"><b>Link</b></a>`)).toBe(false);
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ openLink }, "*");
  });

  it("opens a link to another website that would replace the app", () => {
    expect(click(`<a href="https://example.com/a"><b>Link</b></a>`)).toBe(false);
    expect(postMessage).toHaveBeenCalledOnce();
  });

  it.each([
    ["a link that stays in the app", `<a href="#a"><b>Link</b></a>`],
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
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ openLink: "https://example.com/a" }, "*");
    expect(originalOpen).not.toHaveBeenCalled();
    postMessage.mockClear();
    window.open("https://example.com/a", "login", "popup,width=520");
    window.open("", "_blank");
    expect(postMessage).not.toHaveBeenCalled();
    expect(originalOpen).toHaveBeenCalledTimes(2);
  });
});
