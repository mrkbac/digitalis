// SPDX-License-Identifier: MPL-2.0

import { matchesCombo, type KeyCombo } from "@digitalis/suite-base/util/keyboardShortcuts";

/** A key and the modifiers held with it, in the embed SDK's words. */
type Binding = {
  /** `KeyboardEvent.code` ("KeyW", "Space") or `KeyboardEvent.key` ("w", "Escape"). */
  key: string;
  modifiers?: readonly string[];
};

export type EmbedKeybindings = {
  /** Another key for a command of the viewer. `binding: null` turns the command's key off. */
  overrides?: { id: string; binding: Binding | null }[];
  /** Keys that belong to the host page. */
  custom?: { id: string; binding: Binding }[];
};

const TOGGLE_SETTINGS = "toggleSettings";

/** The viewer's own key for each command of the SDK that this page has. */
const COMMANDS: Record<string, KeyCombo | typeof TOGGLE_SETTINGS> = {
  "player.togglePlayback": { key: " " },
  "player.seekBackwardMedium": { key: "ArrowLeft", shift: false, alt: false },
  "player.seekForwardMedium": { key: "ArrowRight", shift: false, alt: false },
  "player.seekBackwardSmall": { key: "ArrowLeft", shift: true, alt: false },
  "player.seekForwardSmall": { key: "ArrowRight", shift: true, alt: false },
  "player.seekBackwardLarge": { key: "ArrowLeft", shift: false, alt: true },
  "player.seekForwardLarge": { key: "ArrowRight", shift: false, alt: true },
  "player.seekStart": { key: "Home" },
  "player.seekEnd": { key: "End" },
  "player.speedUp": { key: "ArrowUp", shift: true, alt: false },
  "player.speedDown": { key: "ArrowDown", shift: true, alt: false },
  "player.trimRangeStart": { key: "i" },
  "player.trimRangeEnd": { key: "o" },
  "panel.selectAll": { key: "a", mod: true },
  "panel.stepForward": { key: "n", shift: false, alt: false },
  "panel.stepBackward": { key: "n", shift: true, alt: false },
  "panel.plot.resetView": { key: "r" },
  "panel.threeDee.togglePerspective": { key: "3" },
  "panel.threeDee.resetCamera": { key: "1" },
  "panel.threeDee.toggleInspector": { key: "i" },
  "panel.threeDee.moveForward": { key: "w", shift: false },
  "panel.threeDee.moveLeft": { key: "a", shift: false },
  "panel.threeDee.moveBackward": { key: "s", shift: false },
  "panel.threeDee.moveRight": { key: "d", shift: false },
  "panel.threeDee.rotateUp": { key: "w", shift: true },
  "panel.threeDee.rotateLeft": { key: "a", shift: true },
  "panel.threeDee.rotateDown": { key: "s", shift: true },
  "panel.threeDee.rotateRight": { key: "d", shift: true },
  "panel.settings.toggleOpen": TOGGLE_SETTINGS,
  "sidebar.left.toggleVisibility": TOGGLE_SETTINGS,
};

const isMac = () => /mac|iphone|ipad/i.test(navigator.userAgent);

function matchesBinding(event: KeyboardEvent, { key, modifiers = [] }: Binding): boolean {
  if (event.code !== key && event.key.toLowerCase() !== key.toLowerCase()) {
    return false;
  }
  const primary = modifiers.includes("PrimaryModifier");
  return (
    event.metaKey === (modifiers.includes("Meta") || (primary && isMac())) &&
    event.ctrlKey === (modifiers.includes("Control") || (primary && !isMac())) &&
    event.altKey === modifiers.includes("Alt") &&
    event.shiftKey === modifiers.includes("Shift")
  );
}

/** Text goes into the field it is typed in; only combinations like Ctrl+S are shortcuts there. */
function isTyping(event: KeyboardEvent): boolean {
  const { target } = event;
  return (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea, .monaco-editor") != undefined)
  );
}

/** The event of a command's own key, as the viewer's shortcuts expect it. */
function ownKeyEvent(combo: KeyCombo, { type, repeat }: KeyboardEvent): KeyboardEvent {
  return new KeyboardEvent(type, {
    key: combo.key,
    // The 3D camera reads the position of the key
    code: /^[a-z]$/.test(combo.key) ? `Key${combo.key.toUpperCase()}` : undefined,
    ctrlKey: combo.mod,
    shiftKey: combo.shift,
    altKey: combo.alt,
    repeat,
    bubbles: true,
    cancelable: true,
  });
}

/** The commands a host names that this page doesn't have. */
export function unsupportedCommands({ overrides = [] }: EmbedKeybindings): string[] {
  return overrides.filter(({ id }) => !Object.hasOwn(COMMANDS, id)).map(({ id }) => id);
}

/**
 * Applies a host's keys, before anything in the page sees them: a host's own key is reported to it,
 * and a command's new key is turned into the key the viewer has for it, whose old key then does
 * nothing. Returns a function that ends it.
 */
export function applyKeybindings(
  { overrides = [], custom = [] }: EmbedKeybindings,
  actions: { onCustom: (id: string) => void; toggleSettings: () => void },
): () => void {
  const remapped = overrides.flatMap(({ id, binding }) => {
    const command = Object.hasOwn(COMMANDS, id) ? COMMANDS[id] : undefined;
    return command == undefined ? [] : [{ command, binding }];
  });
  const translated = new WeakSet<Event>();

  const handle = (event: KeyboardEvent) => {
    if (translated.has(event) || isTyping(event)) {
      return;
    }
    const isNewPress = event.type === "keydown" && !event.repeat;
    const own = custom.find(({ binding }) => matchesBinding(event, binding));
    const override = own
      ? undefined
      : remapped.find(({ binding }) => binding != undefined && matchesBinding(event, binding));
    const isReplaced = remapped.some(
      ({ command }) => command !== TOGGLE_SETTINGS && matchesCombo(event, command),
    );
    if (!own && !override && !isReplaced) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (own) {
      if (isNewPress) {
        actions.onCustom(own.id);
      }
    } else if (override?.command === TOGGLE_SETTINGS) {
      if (isNewPress) {
        actions.toggleSettings();
      }
    } else if (override) {
      const next = ownKeyEvent(override.command, event);
      translated.add(next);
      event.target?.dispatchEvent(next);
    }
  };
  window.addEventListener("keydown", handle, true);
  window.addEventListener("keyup", handle, true);
  return () => {
    window.removeEventListener("keydown", handle, true);
    window.removeEventListener("keyup", handle, true);
  };
}
