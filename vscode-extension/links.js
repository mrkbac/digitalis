// SPDX-License-Identifier: MPL-2.0

// Runs in the app's page, see build.mjs. VS Code blocks new windows, so links that open one would do
// nothing. Asks the extension (app.js) to open them in the user's browser.

// Any website can show this page in a frame, but only VS Code may see the links
const vsCode = window.location.ancestorOrigins?.[0];
if (vsCode?.startsWith("vscode-webview://")) {
  const isOwn = (url) => url.origin === window.location.origin;

  /** Whether the extension takes care of it. Our own addresses, such as recordings, stay private. */
  const openLink = (url) => {
    if (isOwn(url) || !/^(https?|mailto):$/.test(url.protocol)) {
      return false;
    }
    window.parent.postMessage({ openLink: url.href }, vsCode);
    return true;
  };

  window.addEventListener("click", (event) => {
    const link = event.composedPath().find((element) => element instanceof HTMLAnchorElement);
    if (!link?.href || link.hasAttribute("download") || event.defaultPrevented) {
      return;
    }
    // A click into text that is being edited only places the cursor
    const isEdited = link.closest("[contenteditable=true]") != undefined;
    if (!isEdited && openLink(new URL(link.href))) {
      event.preventDefault();
    }
  });

  const open = window.open.bind(window);
  window.open = (address, target, features) => {
    const url = new URL(address || "about:blank", window.location.href);
    if (isOwn(url) && url.pathname === "/") {
      // "Open new tab" opens the website
      url.href = "https://digitalis.marko.im/";
    }
    // The app wants to talk to its popups, and has a message for when they are blocked
    if (features?.includes("popup") || !openLink(url)) {
      return open(address, target, features);
    }
    return null;
  };
}
