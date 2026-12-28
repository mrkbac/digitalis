/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { applyKeybindings, unsupportedCommands, type EmbedKeybindings } from "./embedKeybindings";

/** What the page's own shortcuts see of the keys pressed, as "Shift+w" and the like. */
function setup(keybindings: EmbedKeybindings) {
  const seen: string[] = [];
  const listener = (event: KeyboardEvent) => {
    seen.push([...(event.shiftKey ? ["Shift"] : []), event.key].join("+"));
  };
  document.addEventListener("keydown", listener);
  const actions = { onCustom: vi.fn(), toggleSettings: vi.fn() };
  const end = applyKeybindings(keybindings, actions);
  onTestFinished(() => {
    end();
    document.removeEventListener("keydown", listener);
    document.body.replaceChildren();
  });
  return { seen, actions, end };
}

function press(init: KeyboardEventInit, target: HTMLElement = document.body): boolean {
  return target.dispatchEvent(
    new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
  );
}

describe("applyKeybindings", () => {
  it("moves a command to the host's key and leaves other keys alone", () => {
    const { seen, end } = setup({
      overrides: [
        { id: "player.togglePlayback", binding: { key: "p" } },
        { id: "panel.threeDee.rotateUp", binding: { key: "KeyU", modifiers: ["Alt"] } },
      ],
    });
    press({ key: "p" });
    expect(press({ key: " " })).toBe(false); // its old key is free, and does not scroll either
    press({ key: "p", ctrlKey: true });
    press({ key: "ü", code: "KeyU", altKey: true });
    press({ key: "ArrowLeft" });
    expect(seen).toEqual([" ", "p", "Shift+w", "ArrowLeft"]);

    end();
    press({ key: " " });
    expect(seen.at(-1)).toBe(" ");
  });

  it("turns a command's key off", () => {
    const { seen } = setup({ overrides: [{ id: "player.togglePlayback", binding: null }] });
    press({ key: " " });
    expect(seen).toEqual([]);
  });

  it("reports the host's own keys once per press, before a command's", () => {
    const { seen, actions } = setup({
      custom: [{ id: "save", binding: { key: "s", modifiers: ["PrimaryModifier"] } }],
      overrides: [{ id: "player.seekEnd", binding: { key: "s", modifiers: ["Control"] } }],
    });
    press({ key: "s", ctrlKey: true });
    press({ key: "s", ctrlKey: true, repeat: true });
    expect(actions.onCustom.mock.calls).toEqual([["save"]]);
    expect(seen).toEqual([]);
  });

  it("opens the settings, which have no key of their own here", () => {
    const { actions } = setup({
      overrides: [{ id: "sidebar.left.toggleVisibility", binding: { key: "F2" } }],
    });
    press({ key: "F2", code: "F2" });
    expect(actions.toggleSettings).toHaveBeenCalledTimes(1);
  });

  it("leaves typing alone", () => {
    const input = document.createElement("input");
    document.body.append(input);
    const { seen, actions } = setup({ custom: [{ id: "x", binding: { key: "x" } }] });
    press({ key: "x" }, input);
    expect(seen).toEqual(["x"]);
    expect(actions.onCustom).not.toHaveBeenCalled();
  });

  it("names the commands this page lacks", () => {
    const binding = { key: "p" };
    expect(
      unsupportedCommands({
        overrides: [
          { id: "player.createEvent", binding },
          { id: "player.seekEnd", binding },
          { id: "toString", binding },
        ],
      }),
    ).toEqual(["player.createEvent", "toString"]);
  });
});
