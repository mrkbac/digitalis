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
  const panel = document.createElement("div");
  panel.dataset.panelId = "3D!a";
  document.body.append(panel);
  const actions = { onCustom: vi.fn(), toggleSettings: vi.fn() };
  const end = applyKeybindings(keybindings, actions);
  onTestFinished(() => {
    end();
    document.removeEventListener("keydown", listener);
    document.body.replaceChildren();
  });
  return { seen, actions, end, panel };
}

function press(init: KeyboardEventInit, target: HTMLElement = document.body): boolean {
  return target.dispatchEvent(
    new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
  );
}

describe("applyKeybindings", () => {
  it("moves a command to the host's key and leaves other keys alone", () => {
    const { seen, end } = setup({
      overrides: [{ id: "player.togglePlayback", binding: { key: "p" } }],
    });
    press({ key: "p", code: "KeyP" });
    press({ key: " ", code: "Space" }); // its old key is free
    press({ key: "p", ctrlKey: true });
    press({ key: "ArrowLeft" });
    expect(seen).toEqual([" ", "p", "ArrowLeft"]);

    end();
    press({ key: " " });
    expect(seen.at(-1)).toBe(" ");
  });

  it("does nothing behind an open dialog", () => {
    const { seen } = setup({ overrides: [{ id: "player.togglePlayback", binding: { key: "p" } }] });
    const dialog = document.createElement("div");
    dialog.className = "ui-Modal";
    document.body.append(dialog);
    press({ key: "p", code: "KeyP" }, dialog);
    expect(seen).toEqual(["p"]);
  });

  it("leaves a command's old key to the focused element, e.g. a panel's emergency stop", () => {
    const { seen } = setup({
      overrides: [
        { id: "player.togglePlayback", binding: { key: "p" } },
        { id: "panel.threeDee.moveForward", binding: { key: "ArrowUp" } },
      ],
    });
    const teleop = document.createElement("div");
    document.body.append(teleop);
    const keys: string[] = [];
    teleop.dataset.panelId = "Teleop!a";
    teleop.addEventListener("keydown", (event) => keys.push(event.key));
    teleop.addEventListener("keyup", (event) => keys.push(`${event.key} up`));
    expect(press({ key: " ", code: "Space" }, teleop)).toBe(true);
    press({ key: "w", code: "KeyW" }, teleop);
    teleop.dispatchEvent(new KeyboardEvent("keyup", { key: "w", code: "KeyW", bubbles: true }));
    press({ key: "p", code: "KeyP" }, teleop); // plays, and is no Space for the panel
    expect(keys).toEqual([" ", "w", "w up"]);
    expect(seen).toEqual(["w", " "]);
  });

  it("never takes a Teleop panel's stop keys, nor any key going up", () => {
    const { actions } = setup({
      custom: [
        { id: "noop", binding: { key: " " } },
        { id: "turbo", binding: { key: "w", modifiers: ["Shift"] } },
      ],
    });
    const teleop = document.createElement("div");
    teleop.dataset.panelId = "Teleop!a";
    document.body.append(teleop);
    const keys: string[] = [];
    teleop.addEventListener("keydown", (event) => keys.push(event.key));
    teleop.addEventListener("keyup", (event) => keys.push(`${event.key} up`));
    press({ key: " ", code: "Space" }, teleop);
    press({ key: "w", code: "KeyW" }, teleop);
    press({ key: "W", code: "KeyW", shiftKey: true, repeat: true }, teleop);
    teleop.dispatchEvent(new KeyboardEvent("keyup", { key: "W", code: "KeyW", bubbles: true }));
    expect(keys).toEqual([" ", "w", "W up"]);
    press({ key: " ", code: "Space" });
    expect(actions.onCustom.mock.calls).toEqual([["noop"]]);
  });

  it("moves the 3D panel's keys inside it", () => {
    const { seen, panel } = setup({
      overrides: [{ id: "panel.threeDee.rotateUp", binding: { key: "KeyU", modifiers: ["Alt"] } }],
    });
    press({ key: "ü", code: "KeyU", altKey: true }, panel);
    press({ key: "W", code: "KeyW", shiftKey: true }, panel);
    expect(seen).toEqual(["Shift+w"]);
  });

  it("matches a character that Alt or Shift changes", () => {
    const { actions } = setup({
      custom: [
        { id: "pi", binding: { key: "p", modifiers: ["Alt"] } },
        { id: "one", binding: { key: "1", modifiers: ["Shift"] } },
      ],
    });
    press({ key: "π", code: "KeyP", altKey: true });
    press({ key: "!", code: "Digit1", shiftKey: true });
    expect(actions.onCustom.mock.calls).toEqual([["pi"], ["one"]]);
  });

  it("turns a command's key off", () => {
    const { seen } = setup({
      overrides: [
        { id: "player.togglePlayback", binding: null },
        { id: "player.speedDown", binding: null },
      ],
    });
    press({ key: " " });
    press({ key: "<", shiftKey: true });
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
