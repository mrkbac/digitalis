// SPDX-License-Identifier: MPL-2.0

// Runs in the app's page, see build.mjs. The login page doesn't work in a frame, so the app asks the
// extension (login.js) to log in and to keep the tokens. The app's side is api/organization/loginHost.ts.

// Any website can show this page in a frame, but only VS Code may see tokens
const editor = window.location.ancestorOrigins?.[0];
if (editor?.startsWith("vscode-webview://")) {
  const waiting = new Map();
  // Not from 0: after a reload, answers to the page before must not match
  let lastId = Date.now();

  const ask = async (method, argument) =>
    await new Promise((resolve, reject) => {
      const id = lastId++;
      waiting.set(id, { resolve, reject });
      window.parent.postMessage({ loginRequest: { id, method, argument } }, editor);
    });

  window.addEventListener("message", ({ source, origin, data }) => {
    if (source !== window.parent || origin !== editor || !data?.loginAnswer) {
      return;
    }
    const { id, result, error } = data.loginAnswer;
    const request = waiting.get(id);
    waiting.delete(id);
    if (error == undefined) {
      request?.resolve(result);
    } else {
      request?.reject(new Error(error));
    }
  });

  window.digitalisLoginHost = {
    redirectUri: async () => await ask("redirectUri"),
    openLogin: async (url) => await ask("openLogin", url),
    readTokens: async () => await ask("readTokens"),
    writeTokens: async (tokens) => {
      await ask("writeTokens", tokens);
    },
    showError: async (message) => {
      await ask("showError", message);
    },
  };
}
