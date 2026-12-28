// SPDX-License-Identifier: MPL-2.0

// Runs in the app's page, see build.mjs. A frame keeps the keys pressed in it, so VS Code's shortcuts
// would stop working while the app has the keyboard. Tells the editor (extension.js) which ones the
// app has no use for.

if (window.parent !== window) {
  // Select all, copy, paste, cut, undo and redo belong to the app
  const EDITING = new Set(["a", "c", "v", "x", "y", "z"]);

  // Option types characters on a Mac
  const isMac = /mac/i.test(navigator.userAgent);

  window.addEventListener("keydown", (event) => {
    const { key, code, keyCode, ctrlKey, metaKey, shiftKey, altKey, repeat } = event;
    const isShortcut =
      ((ctrlKey || metaKey) && !EDITING.has(key.toLowerCase())) ||
      (altKey && !isMac) ||
      /^F\d+$/.test(key);
    // AltGr types characters, and is Ctrl+Alt on Windows
    if (!isShortcut || event.getModifierState("AltGraph")) {
      return;
    }
    // Once every shortcut of the app had its turn
    setTimeout(() => {
      if (!event.defaultPrevented) {
        const press = { key, code, keyCode, ctrlKey, metaKey, shiftKey, altKey, repeat };
        window.parent.postMessage({ unusedKey: press }, "*");
      }
    });
  });
}
