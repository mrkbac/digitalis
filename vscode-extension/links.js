// SPDX-License-Identifier: MPL-2.0

// Runs in the app's page, see build.mjs. VS Code blocks new windows, so links that open one would do
// nothing. Asks the extension (app.js) to open them in the user's browser.

if (window.parent !== window) {
  /** Whether the extension takes care of it */
  const openLink = (address) => {
    const url = new URL(address, window.location.href);
    if (!/^(https?|mailto):$/.test(url.protocol)) {
      return false;
    }
    // Such as the guide's website, which isn't part of the extension
    const isOwn = url.origin === window.location.origin;
    const link = isOwn ? `https://digitalis.marko.im${url.pathname}${url.search}` : url.href;
    window.parent.postMessage({ openLink: link }, "*");
    return true;
  };

  window.addEventListener("click", (event) => {
    const link = event.composedPath().find((element) => element instanceof HTMLAnchorElement);
    if (link?.target === "_blank" && !event.defaultPrevented && openLink(link.href)) {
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
