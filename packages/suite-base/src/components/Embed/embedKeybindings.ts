// SPDX-License-Identifier: MPL-2.0

import { TELEOP_SHORTCUTS } from "@digitalis/suite-base/panels/Teleop/shortcuts";
import {
  findShortcut,
  matchesCombo,
  type KeyCombo,
} from "@digitalis/suite-base/util/keyboardShortcuts";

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

/** The viewer's own keys for each command of the SDK that this page has; a new key acts as the first. */
const COMMANDS: Record<string, readonly KeyCombo[] | typeof TOGGLE_SETTINGS> = {
  "player.togglePlayback": [{ key: " " }],
  "player.seekBackwardMedium": [{ key: "ArrowLeft", shift: false, alt: false }],
  "player.seekForwardMedium": [{ key: "ArrowRight", shift: false, alt: false }],
  "player.seekBackwardSmall": [{ key: "ArrowLeft", shift: true, alt: false }],
  "player.seekForwardSmall": [{ key: "ArrowRight", shift: true, alt: false }],
  "player.seekBackwardLarge": [{ key: "ArrowLeft", shift: false, alt: true }],
  "player.seekForwardLarge": [{ key: "ArrowRight", shift: false, alt: true }],
  "player.seekStart": [{ key: "Home" }],
  "player.seekEnd": [{ key: "End" }],
  "player.speedUp": [{ key: "ArrowUp", shift: true, alt: false }, { key: ">" }],
  "player.speedDown": [{ key: "ArrowDown", shift: true, alt: false }, { key: "<" }],
  "player.trimRangeStart": [{ key: "i" }],
  "player.trimRangeEnd": [{ key: "o" }],
  "panel.selectAll": [{ key: "a", mod: true }],
  "panel.stepForward": [{ key: "n", shift: false, alt: false }],
  "panel.stepBackward": [{ key: "n", shift: true, alt: false }],
  "panel.plot.resetView": [{ key: "r" }],
  "panel.threeDee.togglePerspective": [{ key: "3" }],
  "panel.threeDee.resetCamera": [{ key: "1" }],
  "panel.threeDee.toggleInspector": [{ key: "i" }],
  "panel.threeDee.moveForward": [{ key: "w", shift: false }],
  "panel.threeDee.moveLeft": [{ key: "a", shift: false }],
  "panel.threeDee.moveBackward": [{ key: "s", shift: false }],
  "panel.threeDee.moveRight": [{ key: "d", shift: false }],
  "panel.threeDee.rotateUp": [{ key: "w", shift: true }],
  "panel.threeDee.rotateLeft": [{ key: "a", shift: true }],
  "panel.threeDee.rotateDown": [{ key: "s", shift: true }],
  "panel.threeDee.rotateRight": [{ key: "d", shift: true }],
  "panel.settings.toggleOpen": TOGGLE_SETTINGS,
  "sidebar.left.toggleVisibility": TOGGLE_SETTINGS,
};

/** The 3D panel listens for its keys itself; the other commands listen on the document. */
const isThreeDee = (id: string) => id.startsWith("panel.threeDee.");

const isMac = () => /mac|iphone|ipad/i.test(navigator.userAgent);

/** What each key types without modifiers, where the browser tells (Chromium). */
type KeyboardLayout = { get: (code: string) => string | undefined };
type KeyboardNavigator = { keyboard?: { getLayoutMap?: () => Promise<KeyboardLayout> } };

/** The character of a key without its modifiers: Alt or Shift can make it type another one. */
function plainKey({ code, key }: KeyboardEvent, keyboard: KeyboardLayout | undefined): string {
  return keyboard?.get(code) ?? /^(?:Key|Digit)(.)$/.exec(code)?.[1] ?? key;
}

function matchesBinding(
  event: KeyboardEvent,
  { key, modifiers = [] }: Binding,
  keyboard: KeyboardLayout | undefined,
): boolean {
  const typed = event.altKey || event.shiftKey ? plainKey(event, keyboard) : event.key;
  if (
    event.code !== key &&
    ![event.key, typed].some((k) => k.toLowerCase() === key.toLowerCase())
  ) {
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

function isEditable({ target }: Event): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea, .monaco-editor") != undefined)
  );
}

/** Text goes into the field it is typed in; only combinations like Ctrl+S are shortcuts there. */
function isTyping(event: KeyboardEvent): boolean {
  return !event.ctrlKey && !event.metaKey && !event.altKey && isEditable(event);
}

const isInThreeDee = ({ target }: Event) =>
  target instanceof Element && target.closest('[data-panel-id^="3D!"]') != undefined;

/** The viewer's shortcuts don't work behind an open dialog. */
const isInDialog = ({ target }: Event) =>
  target instanceof Element && target.closest(".ui-Modal") != undefined;

/** No host may take the keys that stop a robot from the Teleop panel that drives it. */
const isEmergencyStop = (event: KeyboardEvent) =>
  event.target instanceof Element &&
  event.target.closest('[data-panel-id^="Teleop!"]') != undefined &&
  findShortcut(TELEOP_SHORTCUTS, event)?.id === "teleop.stop";

/** The press of a command's own key, as the viewer's shortcuts expect it. */
function ownKeyPress(combo: KeyCombo, { repeat }: KeyboardEvent): KeyboardEvent {
  return new KeyboardEvent("keydown", {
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
 * Applies a host's keys: its own keys are reported to it, and a command's new key is turned into the
 * key the viewer has for it. The command's old key then no longer reaches that command, but still
 * works for everything else. Only presses are taken: a panel that acts while a key is held must always
 * see it go up. Returns a function that ends it.
 */
export function applyKeybindings(
  { overrides = [], custom = [] }: EmbedKeybindings,
  actions: { onCustom: (id: string) => void; toggleSettings: () => void },
): () => void {
  const remapped = overrides.flatMap(({ id, binding }) => {
    const keys = Object.hasOwn(COMMANDS, id) ? COMMANDS[id] : undefined;
    return keys == undefined ? [] : [{ keys, binding, isThreeDee: isThreeDee(id) }];
  });
  const translated = new WeakSet<Event>();
  let keyboard: KeyboardLayout | undefined;
  void (navigator as KeyboardNavigator).keyboard?.getLayoutMap?.().then(
    (layout) => {
      keyboard = layout;
    },
    () => {}, // not allowed in this frame: the key positions of a US keyboard are close enough
  );

  const take = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const isOldKey = (event: KeyboardEvent, scope: "3d" | "document") =>
    remapped.some(
      (command) =>
        command.isThreeDee === (scope === "3d") &&
        command.keys !== TOGGLE_SETTINGS &&
        command.keys.some((combo) => matchesCombo(event, combo)),
    );

  const onKeyDown = (event: KeyboardEvent) => {
    if (translated.has(event) || isTyping(event) || isEmergencyStop(event)) {
      return;
    }
    const own = custom.find(({ binding }) => matchesBinding(event, binding, keyboard));
    if (own) {
      take(event);
      if (!event.repeat) {
        actions.onCustom(own.id);
      }
      return;
    }
    const inThreeDee = isInThreeDee(event);
    const command = remapped.find(
      ({ binding, ...rest }) =>
        binding != undefined &&
        (rest.isThreeDee ? inThreeDee : !isInDialog(event)) &&
        matchesBinding(event, binding, keyboard),
    );
    if (command) {
      take(event);
      if (command.keys !== TOGGLE_SETTINGS) {
        const next = ownKeyPress(command.keys[0]!, event);
        translated.add(next);
        (command.isThreeDee ? event.target : document)?.dispatchEvent(next);
      } else if (!event.repeat) {
        actions.toggleSettings();
      }
    } else if (inThreeDee && isOldKey(event, "3d")) {
      take(event);
    }
  };
  // Between the focused element, which may use the key itself, and the shortcuts on the document
  const onUnusedKeyDown = (event: KeyboardEvent) => {
    if (!translated.has(event) && isOldKey(event, "document")) {
      event.stopPropagation();
    }
  };
  window.addEventListener("keydown", onKeyDown, true);
  document.documentElement.addEventListener("keydown", onUnusedKeyDown);
  return () => {
    window.removeEventListener("keydown", onKeyDown, true);
    document.documentElement.removeEventListener("keydown", onUnusedKeyDown);
  };
}
