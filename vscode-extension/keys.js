// SPDX-License-Identifier: MPL-2.0

// Runs in the app's page, see build.mjs. A frame keeps the keys pressed in it, so VS Code's shortcuts
// would stop working while the app has the keyboard. Tells the editor (extension.js) which ones the
// app has no use for.

if (window.parent !== window) {
  // Select all, copy, paste, cut, undo and redo belong to the app
  const EDITING = new Set(["a", "c", "v", "x", "y", "z"]);
  const MODIFIERS = new Set(["Alt", "Control", "Meta", "Shift"]);
  // Option types characters on a Mac
  const isMac = /mac/i.test(navigator.userAgent);
  // Whether VS Code may think that a modifier is still held
  let hasSentShortcut = false;

  const send = (type, { key, code, keyCode, ctrlKey, metaKey, shiftKey, altKey, repeat }) => {
    const init = { key, code, keyCode, ctrlKey, metaKey, shiftKey, altKey, repeat };
    window.parent.postMessage({ unusedKey: { type, init } }, "*");
  };

  window.addEventListener("keydown", (event) => {
    const { key, ctrlKey, metaKey, altKey } = event;
    const isShortcut =
      ((ctrlKey || metaKey) && !EDITING.has(key.toLowerCase())) ||
      (altKey && !isMac) ||
      /^F\d+$/.test(key);
    // AltGr types characters, and is Ctrl+Alt on Windows
    if (!isShortcut || MODIFIERS.has(key) || event.getModifierState("AltGraph")) {
      return;
    }
    // Once every shortcut of the app had its turn
    setTimeout(() => {
      if (!event.defaultPrevented) {
        hasSentShortcut = true;
        send("keydown", event);
      }
    });
  });

  window.addEventListener("keyup", (event) => {
    if (hasSentShortcut && MODIFIERS.has(event.key)) {
      hasSentShortcut = event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
      send("keyup", event);
    }
  });

  // The keys go up elsewhere
  window.addEventListener("blur", () => {
    if (hasSentShortcut) {
      hasSentShortcut = false;
      send("keyup", new KeyboardEvent("keyup"));
    }
  });
}
