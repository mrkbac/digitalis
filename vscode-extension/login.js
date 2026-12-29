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
  /** The sessions that VS Code was last told about */
  #sessions;
  /** By `state` of the login, the function that gets the address it led back to */
  #waiting = new Map();
  /** Ends the login that waits in this window */
  #cancel;

  onDidChangeSessions = this.#changed.event;

  constructor(context) {
    this.#context = context;
    // The keyring may be locked
    this.#sessions = this.getSessions().catch(() => []);
    context.subscriptions.push(
      this.#changed,
      vscode.window.registerUriHandler({
        handleUri: (uri) => {
          const state = new URLSearchParams(uri.query).get("state");
          const resolve = this.#waiting.get(state);
          if (resolve) {
            resolve(uri.toString(true));
          } else {
            // Its tab was closed or the window reloaded
            void vscode.window.showWarningMessage(
              "Digitalis no longer waited for this login. Please log in again from the app.",
            );
          }
        },
      }),
      context.secrets.onDidChange(async ({ key }) => {
        if (key === TOKENS_KEY) {
          const before = this.#sessions;
          this.#sessions = this.getSessions();
          const [removed, added] = await Promise.all([before, this.#sessions]);
          const [old, current] = [removed[0]?.account, added[0]?.account];
          // A new name, too: VS Code doesn't rename an account that is only reported as changed
          if (old?.id !== current?.id || old?.label !== current?.label) {
            this.#changed.fire({ added, removed, changed: [] });
          }
        }
      }),
      vscode.authentication.registerAuthenticationProvider("digitalis", "Digitalis", this),
    );
  }

  /** Runs what loginHost.js asked for in a tab that aborts `closed`. */
  async answer(method, argument, closed) {
    try {
      switch (method) {
        case "redirectUri":
          return { result: await this.#redirectUri() };
        case "openLogin":
          return { result: await this.#openLogin(argument, closed) };
        case "readTokens":
          return { result: await this.#context.secrets.get(TOKENS_KEY) };
        case "writeTokens":
          await this.#writeTokens(argument);
          return {};
        case "showError":
          void vscode.window.showErrorMessage(argument);
          return {};
        default:
          throw new Error(`Unknown request: ${method}`);
      }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }

  async getSessions() {
    const tokens = JSON.parse((await this.#context.secrets.get(TOKENS_KEY)) ?? "{}");
    return tokens.idToken == undefined
      ? []
      : // Other extensions can ask for the session, and have no business with the token
        [{ id: "digitalis", account: accountOf(tokens.idToken), scopes: [], accessToken: "" }];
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

  /** The address the login page led back to, or undefined if the user cancelled or closed the tab. */
  async #openLogin(address, closed) {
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
          const cancel = () => {
            resolve(undefined);
          };
          // The user started again instead of finishing
          this.#cancel?.();
          this.#cancel = cancel;
          cancellation.onCancellationRequested(cancel);
          closed.addEventListener("abort", cancel);
          // As text: a Uri decodes the address. False can mean that the user copied it instead, so
          // that isn't the end.
          vscode.env.openExternal(address).then(undefined, reject);
        }).finally(() => this.#waiting.delete(state)),
    );
  }
}

module.exports = { Login };
