// SPDX-License-Identifier: MPL-2.0

const vscode = require("vscode");

const TOKENS_KEY = "tokens";

/** The user in an id_token. Only for showing the name, so the signature doesn't matter. */
function accountOf(idToken) {
  const { sub, name } = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString());
  return { id: sub, label: name ?? sub };
}

/**
 * Logs in for the app, which can't show the login page in a tab, and shows the account in VS Code's
 * Accounts menu. The tokens are in VS Code's secret storage, which all windows share.
 */
class Login {
  #context;
  #changed = new vscode.EventEmitter();
  /** What VS Code knows as signed in */
  #sessions = [];
  /** By `state` of the login, the function that gets the address it led back to */
  #waiting = new Map();

  onDidChangeSessions = this.#changed.event;

  constructor(context) {
    this.#context = context;
    context.subscriptions.push(
      this.#changed,
      vscode.window.registerUriHandler({
        handleUri: (uri) => {
          const state = new URLSearchParams(uri.query).get("state");
          this.#waiting.get(state)?.(uri.toString(true));
        },
      }),
      context.secrets.onDidChange(async ({ key }) => {
        if (key === TOKENS_KEY) {
          const removed = this.#sessions;
          const added = await this.getSessions();
          if (removed[0]?.account.id !== added[0]?.account.id) {
            this.#changed.fire({ added, removed, changed: [] });
          }
        }
      }),
      vscode.authentication.registerAuthenticationProvider("digitalis", "Digitalis", this),
    );
  }

  /** Runs what loginHost.js asked for. */
  async answer(method, argument) {
    try {
      switch (method) {
        case "redirectUri":
          return { result: await this.#redirectUri() };
        case "openLogin":
          return { result: await this.#openLogin(argument) };
        case "readTokens":
          return { result: await this.#context.secrets.get(TOKENS_KEY) };
        case "writeTokens":
          await this.#writeTokens(argument);
          return {};
        default:
          throw new Error(`Unknown request: ${method}`);
      }
    } catch (error) {
      return { error: error.message };
    }
  }

  async getSessions() {
    const tokens = JSON.parse((await this.#context.secrets.get(TOKENS_KEY)) ?? "{}");
    this.#sessions =
      tokens.idToken == undefined
        ? []
        : // Other extensions can ask for the session, and have no business with the token
          [{ id: "digitalis", account: accountOf(tokens.idToken), scopes: [], accessToken: "" }];
    return this.#sessions;
  }

  async createSession() {
    throw new Error("Open Digitalis and choose Log in from its account menu.");
  }

  async removeSession() {
    const { idToken, endSessionEndpoint } = JSON.parse(
      (await this.#context.secrets.get(TOKENS_KEY)) ?? "{}",
    );
    await this.#writeTokens(undefined);
    if (endSessionEndpoint != undefined && idToken != undefined) {
      const url = new URL(endSessionEndpoint);
      url.searchParams.set("id_token_hint", idToken);
      // A remote machine may have no internet. The login then ends by itself after a while.
      await fetch(url, { signal: AbortSignal.timeout(5000) }).catch(() => {});
    }
  }

  async #writeTokens(tokens) {
    if (tokens == undefined) {
      await this.#context.secrets.delete(TOKENS_KEY);
    } else {
      await this.#context.secrets.store(TOKENS_KEY, tokens);
    }
  }

  async #redirectUri() {
    const { extension } = this.#context;
    const uri = vscode.Uri.parse(`${vscode.env.uriScheme}://${extension.id}/login`);
    // Adds the number of this window, or the answer could go to another one
    return (await vscode.env.asExternalUri(uri)).toString(true);
  }

  /** The address the login page led back to, or undefined if the user cancelled. */
  async #openLogin(address) {
    const { protocol, searchParams } = new URL(address);
    const state = searchParams.get("state");
    if (!/^https?:$/.test(protocol) || !state) {
      throw new Error("This is not a login page.");
    }
    return await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "Log in to Digitalis in your browser",
        cancellable: true,
      },
      async (_progress, cancellation) =>
        await new Promise((resolve, reject) => {
          this.#waiting.set(state, resolve);
          cancellation.onCancellationRequested(() => {
            resolve(undefined);
          });
          // As text: a Uri decodes the address
          vscode.env.openExternal(address).then((isOpen) => {
            if (!isOpen) {
              resolve(undefined);
            }
          }, reject);
        }).finally(() => this.#waiting.delete(state)),
    );
  }
}

module.exports = { Login };
