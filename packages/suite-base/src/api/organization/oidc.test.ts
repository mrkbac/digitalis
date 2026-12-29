/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

const TOKENS_KEY = "lichtblick.organization.tokens";

// Each module instance stands in for one browser tab; they share localStorage and the lock manager.
async function openTab(): Promise<typeof import("./oidc")> {
  vi.resetModules();
  return await import("./oidc");
}

describe("getAccessToken", () => {
  let tail: Promise<unknown>;

  beforeEach(() => {
    tail = Promise.resolve();
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: async (_name: string, callback: () => Promise<unknown>) => {
          const result = tail.then(callback);
          tail = result.catch(() => undefined);
          return await result;
        },
      },
    });
    localStorage.setItem(
      TOKENS_KEY,
      JSON.stringify({
        issuer: "https://idp.example",
        clientId: "app",
        tokenEndpoint: "https://idp.example/token",
        accessToken: "old",
        expiresAt: Date.now() - 1000,
        refreshToken: "refresh-1",
      }) ?? "",
    );
  });

  afterEach(() => {
    delete (navigator as { locks?: unknown }).locks;
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("refreshes a rotating refresh token once when two tabs need it at the same time", async () => {
    const used: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const token = new URLSearchParams(init.body as string).get("refresh_token")!;
        used.push(token);
        await new Promise((resolve) => setTimeout(resolve, 10));
        return new Response(
          JSON.stringify({ access_token: "new", expires_in: 3600, refresh_token: "refresh-2" }),
        );
      }),
    );
    const tabA = await openTab();
    const tabB = await openTab();

    await expect(Promise.all([tabA.getAccessToken(), tabB.getAccessToken()])).resolves.toEqual([
      "new",
      "new",
    ]);
    expect(used).toEqual(["refresh-1"]);
  });
});

describe("startSilentLogin", () => {
  const PAGE = "https://preview.example/?layout=1";
  const oidc = { issuer: "https://idp.example", clientId: "app", scopes: ["openid"] };
  const silent = { ...oidc, silentLogin: true };
  const replace = vi.fn<(url: string) => void>();
  const replaceState = vi.fn();

  /** Loads the page at `url` in the same tab. */
  async function loadPage(url: string): Promise<typeof import("./oidc")> {
    vi.stubGlobal("location", {
      href: url,
      origin: new URL(url).origin,
      search: new URL(url).search,
      reload: vi.fn(),
      replace,
    });
    return await openTab();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    sessionStorage.clear();
    localStorage.clear();
    replace.mockClear();
    replaceState.mockClear();
    vi.spyOn(window.history, "replaceState").mockImplementation(replaceState);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/token")
          ? new Response(JSON.stringify({ access_token: "token", expires_in: 3600 }))
          : new Response(
              JSON.stringify({
                issuer: "https://idp.example",
                authorization_endpoint: "https://idp.example/authorize",
                token_endpoint: "https://idp.example/token",
              }),
            ),
      ),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("logs in without a login page and returns to the page it left", async () => {
    await expect((await loadPage(PAGE)).startSilentLogin(silent)).resolves.toBe(true);

    const request = new URL(replace.mock.calls[0]![0]).searchParams;
    expect(Object.fromEntries(request)).toMatchObject({
      prompt: "none",
      redirect_uri: "https://preview.example/",
      code_challenge_method: "S256",
    });

    const back = await loadPage(`https://preview.example/?code=c&state=${request.get("state")!}`);
    await back.completeLoginRedirect();
    expect(replaceState).toHaveBeenCalledWith(null, "", PAGE);
    await expect(back.getAccessToken()).resolves.toBe("token");
  });

  it("does not loop when there is no session, and tries again after an hour", async () => {
    await (await loadPage(PAGE)).startSilentLogin(silent);
    const state = new URL(replace.mock.calls[0]![0]).searchParams.get("state")!;

    const back = await loadPage(`https://preview.example/?error=login_required&state=${state}`);
    await back.completeLoginRedirect();
    expect(replaceState).toHaveBeenCalledWith(null, "", PAGE);
    await expect(back.startSilentLogin(silent)).resolves.toBe(false);
    expect(replace).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    await expect((await loadPage(PAGE)).startSilentLogin(silent)).resolves.toBe(true);
  });

  it("stays on the page when the server doesn't ask for it", async () => {
    await expect((await loadPage(PAGE)).startSilentLogin(oidc)).resolves.toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });

  it("stays on the page after logging out", async () => {
    const page = await loadPage(PAGE);
    page.logout();
    await expect(page.startSilentLogin(silent)).resolves.toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });

  it("stays on the page when it is cancelled while the provider answers, and can try again", async () => {
    const page = await loadPage(PAGE);
    const controller = new AbortController();
    const attempt = page.startSilentLogin(silent, controller.signal);
    controller.abort();
    await expect(attempt).rejects.toThrow();
    expect(replace).not.toHaveBeenCalled();

    await expect(page.startSilentLogin(silent)).resolves.toBe(true);
  });

  it("gives up when the provider doesn't answer", async () => {
    const timeout = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (_url: string, init?: RequestInit) =>
          await new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new Error("timed out"));
            });
          }),
      ),
    );
    const attempt = (await loadPage(PAGE)).startSilentLogin(silent);
    timeout.abort();
    await expect(attempt).rejects.toThrow("timed out");
    expect(replace).not.toHaveBeenCalled();
    // A slow provider counts as an attempt, so the next page load doesn't wait again.
    await expect((await loadPage(PAGE)).startSilentLogin(silent)).resolves.toBe(false);
  });

  it("stays on the page inside a frame", async () => {
    vi.stubGlobal("top", {});
    await expect((await loadPage(PAGE)).startSilentLogin(silent)).resolves.toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("login through the program that shows the app", () => {
  const EDITOR = "vscode://publisher.name/login?windowId=1";
  const oidc = { issuer: "https://idp.example", clientId: "app", scopes: ["openid"] };
  const reload = vi.fn();
  const fetchMock = vi.fn<(url: string | URL, init?: RequestInit) => Promise<Response>>();
  let shared: string | undefined;
  const showError = vi.fn(async () => undefined);
  let openLogin: (url: string) => string | undefined;

  const stored = (accessToken: string, refreshToken: string, expiresAt: number) =>
    JSON.stringify({
      ...oidc,
      tokenEndpoint: "https://idp.example/token",
      endSessionEndpoint: "https://idp.example/logout",
      idToken: "id",
      accessToken,
      refreshToken,
      expiresAt,
    });

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    shared = undefined;
    showError.mockClear();
    reload.mockClear();
    vi.stubGlobal("location", { href: "http://127.0.0.1:47616/", search: "", reload });
    vi.stubGlobal("digitalisLoginHost", {
      redirectUri: async () => EDITOR,
      openLogin: async (url: string) => openLogin(url),
      readTokens: async () => shared,
      writeTokens: async (tokens: string | undefined) => {
        shared = tokens;
      },
      showError,
    });
    fetchMock.mockReset().mockImplementation(async (url) =>
      String(url).endsWith("/token")
        ? new Response(JSON.stringify({ access_token: "token", expires_in: 3600 }))
        : new Response(
            JSON.stringify({
              issuer: "https://idp.example",
              authorization_endpoint: "https://idp.example/authorize",
              token_endpoint: "https://idp.example/token",
            }),
          ),
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("logs in without leaving the page and shares the tokens", async () => {
    openLogin = (url) => {
      const { searchParams } = new URL(url);
      expect(searchParams.get("redirect_uri")).toBe(EDITOR);
      return `${EDITOR}&code=c&state=${searchParams.get("state")}`;
    };
    await (await openTab()).startLogin(oidc);

    const body = fetchMock.mock.lastCall![1]!.body as URLSearchParams;
    expect(body.get("redirect_uri")).toBe(EDITOR);
    expect(body.get("code")).toBe("c");
    expect(reload).toHaveBeenCalledOnce();
    expect(localStorage).toHaveLength(0);
    await expect((await openTab()).getAccessToken()).resolves.toBe("token");
  });

  it.each([
    ["was cancelled", undefined, 0],
    ["has another state", `${EDITOR}&code=c&state=other`, 1],
    ["was refused", `${EDITOR}&error=login_required`, 1],
  ])("stays logged out when the login %s", async (_name, answer, errors) => {
    openLogin = (url) =>
      answer?.replace("&error", `&state=${new URL(url).searchParams.get("state")}&error`);
    await (await openTab()).startLogin(oidc);
    expect(shared).toBeUndefined();
    expect(reload).not.toHaveBeenCalled();
    expect(showError).toHaveBeenCalledTimes(errors);
  });

  it("uses the tokens of another window that refreshed them first", async () => {
    shared = stored("old", "refresh-1", 0);
    fetchMock.mockImplementation(async () => {
      shared = stored("new", "refresh-2", Date.now() + 3_600_000);
      return new Response(undefined, { status: 400 });
    });
    await expect((await openTab()).getAccessToken()).resolves.toBe("new");
    expect(JSON.parse(shared!)).toMatchObject({ refreshToken: "refresh-2" });
  });

  it("stays logged out when another window logs out during a refresh", async () => {
    shared = stored("old", "refresh-1", 0);
    fetchMock.mockImplementation(async () => {
      shared = undefined;
      return Response.json({ access_token: "new", refresh_token: "refresh-2" });
    });
    await expect((await openTab()).getAccessToken()).resolves.toBeUndefined();
    expect(shared).toBeUndefined();
  });

  it.each([
    ["answers", async () => new Response(), 0],
    [
      "is out of reach",
      async () => {
        throw new TypeError("Failed to fetch");
      },
      1,
    ],
  ])("logs out without leaving the page when the server %s", async (_name, respond, warnings) => {
    fetchMock.mockImplementation(respond);
    shared = stored("token", "refresh-1", Date.now() + 3_600_000);
    const page = await openTab();
    await page.getAccessToken();
    page.logout();
    await vi.waitFor(() => {
      expect(reload).toHaveBeenCalledOnce();
    });
    expect(shared).toBeUndefined();
    expect(String(fetchMock.mock.lastCall![0])).toBe("https://idp.example/logout?id_token_hint=id");
    expect(console.warn).toHaveBeenCalledTimes(warnings);
    vi.mocked(console.warn).mockClear();
  });
});
