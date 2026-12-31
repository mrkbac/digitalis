// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// Browser side of OpenID Connect login: Authorization Code flow with PKCE, token refresh and
// logout. Digitalis has no login screens of its own; the identity provider named by the
// organization API does that.

import Logger from "@digitalis/log";
import { base64Url } from "@digitalis/suite-base/util/base64Url";
import { toError } from "@digitalis/suite-base/util/toError";

import { Schemas } from "./client";
import { type LoginHost, loginHost } from "./loginHost";

const log = Logger.getLogger(__filename);

const TOKENS_KEY = "lichtblick.organization.tokens";
const LOGOUT_TIMEOUT_MS = 5000;
const PENDING_KEY = "lichtblick.organization.pendingLogin";
const SILENT_LOGIN_KEY = "lichtblick.organization.silentLoginAt";
/** Leaves the page alone for this long after a silent login, so a failing one can't loop. */
const SILENT_LOGIN_INTERVAL_MS = 60 * 60 * 1000;
/** The page waits for a silent login, so it gives up when the identity provider is slow. */
const SILENT_LOGIN_TIMEOUT_MS = 5000;
/** Refresh this long before the access token expires. */
const EXPIRY_MARGIN_MS = 30_000;

type Endpoints = {
  issuer: string;
  clientId: string;
  tokenEndpoint: string;
  endSessionEndpoint?: string;
};

type Tokens = Endpoints & {
  accessToken: string;
  expiresAt: number;
  refreshToken?: string;
  idToken?: string;
};

type PendingLogin = Endpoints & {
  state: string;
  verifier: string;
  returnTo: string;
  redirectUri: string;
};

type TokenResponse = {
  access_token: string;
  expires_in?: number;
  refresh_token?: string;
  id_token?: string;
};

/** The exact redirect URI to register with the identity provider. */
export function redirectUri(): string {
  return `${window.location.origin}/`;
}

/**
 * Redirects to the identity provider and back, without showing anything, to pick up a session the
 * browser already has there. A hidden iframe can't do this: browsers block the provider's cookies
 * in it. Returns false, without leaving the page, if the server doesn't ask for it or it was tried
 * recently. Rejects, also without leaving, when aborted or when the provider doesn't answer.
 */
export async function startSilentLogin(
  oidc: Schemas["OidcConfiguration"],
  signal?: AbortSignal,
): Promise<boolean> {
  const lastAttempt = Number(sessionStorage.getItem(SILENT_LOGIN_KEY) ?? 0);
  if (
    oidc.silentLogin !== true ||
    window.self !== window.top ||
    Date.now() - lastAttempt < SILENT_LOGIN_INTERVAL_MS
  ) {
    return false;
  }
  // A failed or slow attempt counts too, so a provider that is down doesn't hold up every page load.
  // Only a cancel by the caller (the page moved on) leaves the next page free to try.
  sessionStorage.setItem(SILENT_LOGIN_KEY, String(Date.now()));
  const timeout = AbortSignal.timeout(SILENT_LOGIN_TIMEOUT_MS);
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let url: string;
  try {
    url = await authorizationUrl(oidc, { prompt: "none" }, deadline);
    deadline.throwIfAborted();
  } catch (error) {
    if (signal?.aborted === true) {
      sessionStorage.setItem(SILENT_LOGIN_KEY, String(lastAttempt));
    }
    throw error;
  }
  // Replaces the history entry, so Back doesn't lead to the logged-out page.
  window.location.replace(url);
  return true;
}

/** Redirects to the identity provider. Comes back to the current page after login. */
export async function startLogin(oidc: Schemas["OidcConfiguration"]): Promise<void> {
  const host = loginHost();
  if (host) {
    await loginWithHost(host, oidc);
  } else {
    window.location.assign(await authorizationUrl(oidc));
  }
}

async function loginWithHost(host: LoginHost, oidc: Schemas["OidcConfiguration"]): Promise<void> {
  try {
    const { url, pending } = await createLogin(oidc, { redirect_uri: await host.redirectUri() });
    const answer = await host.openLogin(url);
    if (answer == undefined) {
      return;
    }
    const params = new URL(answer).searchParams;
    if (params.get("state") !== pending.state) {
      throw new Error("The answer belongs to another login.");
    }
    if (!(await finishLogin(pending, params))) {
      throw new Error(params.get("error_description") ?? "The login page refused.");
    }
    window.location.reload();
  } catch (error) {
    await host.showError(`Couldn't log in: ${toError(error).message}`);
  }
}

/** Remembers a new login for `completeLoginRedirect` and returns the URL that starts it. */
async function authorizationUrl(
  oidc: Schemas["OidcConfiguration"],
  extraParams?: Record<string, string>,
  signal?: AbortSignal,
): Promise<string> {
  const { url, pending } = await createLogin(oidc, extraParams, signal);
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending) ?? "");
  return url;
}

async function createLogin(
  oidc: Schemas["OidcConfiguration"],
  extraParams: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<{ url: string; pending: PendingLogin }> {
  const discovery = await discover(oidc.issuer, signal);
  const verifier = randomString();
  const state = randomString();
  const pending: PendingLogin = {
    issuer: discovery.issuer,
    clientId: oidc.clientId,
    tokenEndpoint: discovery.token_endpoint,
    endSessionEndpoint: discovery.end_session_endpoint,
    state,
    verifier,
    returnTo: window.location.href,
    redirectUri: extraParams.redirect_uri ?? redirectUri(),
  };

  const url = new URL(discovery.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: oidc.clientId,
    redirect_uri: pending.redirectUri,
    scope: oidc.scopes.join(" "),
    state,
    code_challenge: await sha256Base64Url(verifier),
    code_challenge_method: "S256",
    ...(oidc.audience != undefined ? { audience: oidc.audience } : {}),
    ...extraParams,
  }).toString();
  return { url: url.toString(), pending };
}

/**
 * Finishes a login when the page is the identity provider's redirect back: exchanges the code
 * for tokens and restores the URL the user was on. Call before the app reads its URL.
 */
export async function completeLoginRedirect(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const state = params.get("state");
  const pending = readJson<PendingLogin>(sessionStorage, PENDING_KEY);
  if (state == undefined || pending?.state !== state) {
    return;
  }
  sessionStorage.removeItem(PENDING_KEY);
  window.history.replaceState(window.history.state, "", pending.returnTo);
  await finishLogin(pending, params);
}

/** Exchanges the code in the identity provider's answer for tokens. False if there is none. */
async function finishLogin(pending: PendingLogin, params: URLSearchParams): Promise<boolean> {
  const code = params.get("code");
  if (code == undefined) {
    // "login_required": a silent login found no session, so the user logs in with the button
    if (params.get("error") !== "login_required") {
      log.warn("Login was not completed:", params.get("error"), params.get("error_description"));
    }
    return false;
  }
  const iss = params.get("iss");
  if (iss != undefined && iss !== pending.issuer) {
    log.error("Login response came from an unexpected issuer:", iss);
    return false;
  }
  const response = await requestTokens(pending, {
    grant_type: "authorization_code",
    code,
    redirect_uri: pending.redirectUri,
    code_verifier: pending.verifier,
  });
  await saveTokens(pending, response, undefined);
  return true;
}

let refreshing: Promise<string | undefined> | undefined;

/** The current access token, refreshed when needed; undefined when not logged in. */
export async function getAccessToken(): Promise<string | undefined> {
  await loadHostTokens();
  const token = storedToken();
  if (typeof token !== "object") {
    return token;
  }
  refreshing ??= refreshOncePerBrowser().finally(() => {
    refreshing = undefined;
  });
  return await refreshing;
}

/** The host's tokens as of the last look. They stay out of the browser's storage. */
let hostTokens: string | undefined;

/** Another window may have logged in or out, or refreshed the tokens. */
async function loadHostTokens(): Promise<void> {
  hostTokens = await loginHost()?.readTokens();
}

function readTokens(): Tokens | undefined {
  const text = loginHost() ? hostTokens : localStorage.getItem(TOKENS_KEY);
  try {
    return text == undefined ? undefined : (JSON.parse(text) as Tokens);
  } catch {
    return undefined;
  }
}

/** Whether someone has logged in here, also if the access token has expired since. */
export async function hasTokens(): Promise<boolean> {
  await loadHostTokens();
  return readTokens() != undefined;
}

async function writeTokens(tokens: Tokens | undefined): Promise<void> {
  const text = tokens && JSON.stringify(tokens);
  const host = loginHost();
  if (host) {
    hostTokens = text;
    await host.writeTokens(text);
  } else if (text == undefined) {
    localStorage.removeItem(TOKENS_KEY);
  } else {
    localStorage.setItem(TOKENS_KEY, text);
  }
}

type RefreshableTokens = Tokens & { refreshToken: string };

/** The stored access token while valid; the stored tokens when they need a refresh. */
function storedToken(): string | undefined | RefreshableTokens {
  const tokens = readTokens();
  if (!tokens) {
    return undefined;
  }
  if (tokens.expiresAt - EXPIRY_MARGIN_MS > Date.now()) {
    return tokens.accessToken;
  }
  if (tokens.refreshToken == undefined) {
    void writeTokens(undefined);
    return undefined;
  }
  return { ...tokens, refreshToken: tokens.refreshToken };
}

// Refresh tokens rotate: a second tab refreshing with the same token gets it rejected, or the
// identity provider revokes the whole session. Tabs take turns, and a tab that waited uses the
// tokens the previous one stored.
async function refreshOncePerBrowser(): Promise<string | undefined> {
  const run = async () => {
    await loadHostTokens();
    const token = storedToken();
    return typeof token === "object" ? await refresh(token, token.refreshToken) : token;
  };
  return "locks" in navigator
    ? await navigator.locks.request("lichtblick.organization.tokenRefresh", run)
    : await run();
}

/** Forgets the tokens and ends the identity provider session, coming back to this page. */
export function logout(): void {
  const host = loginHost();
  if (host) {
    void logoutWithHost(host);
    return;
  }
  const tokens = readTokens();
  void writeTokens(undefined);
  // Stay logged out, instead of logging in again on the way back.
  sessionStorage.setItem(SILENT_LOGIN_KEY, String(Date.now()));
  if (tokens?.endSessionEndpoint == undefined) {
    window.location.reload();
    return;
  }
  const url = new URL(tokens.endSessionEndpoint);
  url.search = new URLSearchParams({
    client_id: tokens.clientId,
    post_logout_redirect_uri: redirectUri(),
    ...(tokens.idToken != undefined ? { id_token_hint: tokens.idToken } : {}),
  }).toString();
  window.location.assign(url.toString());
}

/** Ends this login only: the browser stays logged in, because the user may use the website there. */
async function logoutWithHost(host: LoginHost): Promise<void> {
  // Or it would store new tokens afterwards
  await refreshing?.catch(() => undefined);
  const tokens = readTokens();
  try {
    await writeTokens(undefined);
  } catch (error) {
    await host.showError(`Couldn't log out: ${toError(error).message}`);
    return;
  }
  if (tokens?.endSessionEndpoint != undefined && tokens.idToken != undefined) {
    const url = new URL(tokens.endSessionEndpoint);
    url.searchParams.set("id_token_hint", tokens.idToken);
    const signal = AbortSignal.timeout(LOGOUT_TIMEOUT_MS);
    await fetch(url, { mode: "no-cors", credentials: "omit", signal }).catch((error: unknown) => {
      log.warn("Couldn't end the login on the server", error);
    });
  }
  window.location.reload();
}

async function refresh(tokens: Tokens, refreshToken: string): Promise<string | undefined> {
  try {
    const response = await requestTokens(tokens, {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
    await loadHostTokens();
    if (readTokens() == undefined) {
      // The user logged out in another window meanwhile
      return undefined;
    }
    return (await saveTokens(tokens, response, refreshToken)).accessToken;
  } catch (error) {
    if (error instanceof TokenRequestError && error.status >= 400 && error.status < 500) {
      await loadHostTokens();
      const current = readTokens();
      if (current != undefined && current.refreshToken !== refreshToken) {
        // Another window of the program refreshed them first
        return current.accessToken;
      }
      // The refresh token was revoked or expired: the user has to log in again.
      await writeTokens(undefined);
    } else {
      log.warn("Token refresh failed, keeping tokens for the next attempt", error);
    }
    return undefined;
  }
}

class TokenRequestError extends Error {
  public constructor(public readonly status: number) {
    super(`Token request failed with ${status}`);
    this.name = "TokenRequestError";
  }
}

async function requestTokens(
  endpoints: Endpoints,
  params: Record<string, string>,
): Promise<TokenResponse> {
  const response = await fetch(endpoints.tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: endpoints.clientId, ...params }),
  });
  if (!response.ok) {
    throw new TokenRequestError(response.status);
  }
  return (await response.json()) as TokenResponse;
}

async function saveTokens(
  endpoints: Endpoints,
  response: TokenResponse,
  previousRefreshToken: string | undefined,
): Promise<Tokens> {
  const previous = readTokens();
  const tokens: Tokens = {
    issuer: endpoints.issuer,
    clientId: endpoints.clientId,
    tokenEndpoint: endpoints.tokenEndpoint,
    endSessionEndpoint: endpoints.endSessionEndpoint,
    accessToken: response.access_token,
    expiresAt: Date.now() + (response.expires_in ?? 3600) * 1000,
    refreshToken: response.refresh_token ?? previousRefreshToken,
    idToken: response.id_token ?? previous?.idToken,
  };
  await writeTokens(tokens);
  return tokens;
}

type Discovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  end_session_endpoint?: string;
};

async function discover(issuer: string, signal?: AbortSignal): Promise<Discovery> {
  const response = await fetch(`${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`, {
    signal,
  });
  if (!response.ok) {
    throw new Error(`Login is unavailable: identity provider returned ${response.status}`);
  }
  const discovery = (await response.json()) as Discovery;
  if (discovery.issuer.replace(/\/+$/, "") !== issuer.replace(/\/+$/, "")) {
    throw new Error(`Identity provider reports a different issuer: ${discovery.issuer}`);
  }
  return discovery;
}

function readJson<T>(storage: Storage, key: string): T | undefined {
  try {
    const value = storage.getItem(key);
    return value == undefined ? undefined : (JSON.parse(value) as T);
  } catch {
    return undefined;
  }
}

function randomString(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return base64Url(new Uint8Array(digest));
}
