// SPDX-License-Identifier: MPL-2.0

/* oxlint-disable no-underscore-dangle, id-denylist -- names of Node.js and VS Code */

import Module from "node:module";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

type Uri = { query: string; toString: () => string };

const listeners = {
  uri: (_uri: Uri) => {},
  secret: async (_event: { key: string }) => {},
  cancel: () => {},
};
const secrets = new Map<string, string>();
const fired = vi.fn();
const showWarningMessage = vi.fn();
const openExternal = vi.fn(async (_url: string) => true);

const vscode = {
  EventEmitter: class {
    public event = vi.fn();
    public fire = fired;
  },
  ProgressLocation: { Notification: 15 },
  Uri: { parse: (text: string) => ({ toString: () => text }) },
  authentication: { registerAuthenticationProvider: vi.fn() },
  env: {
    uriScheme: "vscode",
    asExternalUri: async (uri: Uri) => ({ toString: () => `${uri.toString()}?windowId=1` }),
    openExternal,
  },
  window: {
    registerUriHandler: ({ handleUri }: { handleUri: (uri: Uri) => void }) => {
      listeners.uri = handleUri;
    },
    showWarningMessage,
    showErrorMessage: vi.fn(),
    withProgress: async (_options: unknown, task: (...args: unknown[]) => Promise<unknown>) =>
      await task(undefined, {
        onCancellationRequested: (listener: () => void) => {
          listeners.cancel = listener;
        },
      }),
  },
};

// VS Code provides this module only to a running extension
const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
const load = loader._load;
loader._load = (request, ...rest) => (request === "vscode" ? vscode : load(request, ...rest));

const { Login } = Module.createRequire(import.meta.url)("./login.js");

const LOGIN_PAGE = "https://idp.example/authorize?state=s1";
const tokensOf = (sub: string, name = "Ada") =>
  JSON.stringify({
    idToken: `h.${Buffer.from(JSON.stringify({ sub, name })).toString("base64url")}.s`,
    endSessionEndpoint: "https://idp.example/logout",
  });

describe("Login", () => {
  let login: InstanceType<typeof Login>;
  let tab: AbortController;

  afterAll(() => {
    loader._load = load;
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    secrets.clear();
    fired.mockClear();
    showWarningMessage.mockClear();
    openExternal.mockClear();
    tab = new AbortController();
    login = new Login({
      extension: { id: "publisher.name" },
      subscriptions: [],
      secrets: {
        get: async (key: string) => secrets.get(key),
        store: async (key: string, value: string) => {
          secrets.set(key, value);
          await listeners.secret({ key });
        },
        delete: async (key: string) => {
          secrets.delete(key);
          await listeners.secret({ key });
        },
        onDidChange: (listener: typeof listeners.secret) => {
          listeners.secret = listener;
        },
      },
    });
  });

  const comeBack = (state: string) => {
    const query = `windowId=1&code=c&state=${state}`;
    listeners.uri({ query, toString: () => `vscode://publisher.name/login?${query}` });
  };

  it("sends the user to the browser and takes the answer of this login only", async () => {
    // "Copy" in VS Code's question whether to open the page
    openExternal.mockResolvedValueOnce(false);
    const answer = login.answer("openLogin", LOGIN_PAGE, tab.signal);
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(LOGIN_PAGE);
    comeBack("other");
    expect(showWarningMessage).toHaveBeenCalledOnce();
    comeBack("s1");
    await expect(answer).resolves.toEqual({
      result: "vscode://publisher.name/login?windowId=1&code=c&state=s1",
    });
  });

  it.each([
    [
      "cancels",
      () => {
        listeners.cancel();
      },
    ],
    [
      "closes the tab",
      () => {
        tab.abort();
      },
    ],
  ])("ends the login when the user %s", async (_name, stop) => {
    const answer = login.answer("openLogin", LOGIN_PAGE, tab.signal);
    stop();
    await expect(answer).resolves.toEqual({ result: undefined });
    comeBack("s1");
    expect(showWarningMessage).toHaveBeenCalledOnce();
  });

  it("ends the login that waits when the user starts again", async () => {
    const first = login.answer("openLogin", LOGIN_PAGE, tab.signal);
    void login.answer("openLogin", LOGIN_PAGE.replace("s1", "s2"), tab.signal);
    await expect(first).resolves.toEqual({ result: undefined });
  });

  it.each(["file:///etc/passwd?state=s1", "https://idp.example/"])(
    "doesn't open %s",
    async (url) => {
      await expect(login.answer("openLogin", url, tab.signal)).resolves.toHaveProperty("error");
      expect(openExternal).not.toHaveBeenCalled();
    },
  );

  it("shows the account in VS Code without the token", async () => {
    await login.answer("writeTokens", tokensOf("u1"));
    const session = {
      id: "digitalis",
      account: { id: "u1", label: "Ada" },
      scopes: [],
      accessToken: "",
    };
    expect(fired).toHaveBeenCalledExactlyOnceWith({ added: [session], removed: [], changed: [] });
    // Refreshed
    await login.answer("writeTokens", tokensOf("u1"));
    expect(fired).toHaveBeenCalledOnce();
    await login.answer("writeTokens", tokensOf("u1", "Grace"));
    const renamed = { ...session, account: { id: "u1", label: "Grace" } };
    expect(fired).toHaveBeenLastCalledWith({ added: [renamed], removed: [session], changed: [] });
  });

  it("tells VS Code about a login that something else already asked for", async () => {
    secrets.set("tokens", tokensOf("u1"));
    await login.getSessions();
    await listeners.secret({ key: "tokens" });
    expect(fired).toHaveBeenCalledOnce();
  });

  it("passes on errors without a message", async () => {
    openExternal.mockRejectedValueOnce(undefined);
    await expect(login.answer("openLogin", LOGIN_PAGE, tab.signal)).resolves.toEqual({
      error: "undefined",
    });
  });

  it("logs out from VS Code's account menu, also when the server is out of reach", async () => {
    const fetchMock = vi.fn(async (_url: URL) => {
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", fetchMock);
    await login.answer("writeTokens", tokensOf("u1"));
    await login.removeSession();
    await expect(login.answer("readTokens")).resolves.toEqual({ result: undefined });
    await expect(login.getSessions()).resolves.toEqual([]);
    expect(fired).toHaveBeenLastCalledWith({
      added: [],
      removed: [expect.objectContaining({ account: { id: "u1", label: "Ada" } })],
      changed: [],
    });
    expect(String(fetchMock.mock.lastCall![0])).toContain(
      "https://idp.example/logout?id_token_hint=",
    );
  });
});
