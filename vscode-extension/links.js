// SPDX-License-Identifier: MPL-2.0

// Runs in the app's page, see build.mjs. VS Code blocks new windows, so links that open one would do
// nothing. Asks the extension (app.js) to open them in the user's browser.

if (window.parent !== window) {
  /** Whether the extension takes care of it */
  const openLink = (address) => {
    const url = new URL(address, window.location.href);
    if (url.origin === window.location.origin) {
      // The guide's website isn't part of the extension. Never send away the address of a recording.
      if (!/^\/(docs(\/.*)?)?$/.test(url.pathname)) {
        return false;
      }
      url.href = `https://digitalis.marko.im${url.pathname}`;
    } else if (!/^(https?|mailto):$/.test(url.protocol)) {
      return false;
    }
    window.parent.postMessage({ openLink: url.href }, "*");
    return true;
  };

  window.addEventListener("click", (event) => {
    const link = event.composedPath().find((element) => element instanceof HTMLAnchorElement);
    if (!link?.href || link.hasAttribute("download") || event.defaultPrevented) {
      return;
    }
    // The frame can't show other websites either
    const leavesApp = link.target === "_blank" || link.origin !== window.location.origin;
    // A click into text that is being edited only places the cursor
    const isEdited = link.closest("[contenteditable=true]") != undefined;
    if (leavesApp && !isEdited && openLink(link.href)) {
      event.preventDefault();
    }
  });

  const open = window.open.bind(window);
  window.open = (address, target, features) => {
    // The app wants to talk to its popups, and has a message for when they are blocked
    if (!address || features?.includes("popup") || !openLink(address)) {
      return open(address, target, features);
    }
    return null;
  };
}
