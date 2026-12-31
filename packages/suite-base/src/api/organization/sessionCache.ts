// SPDX-License-Identifier: MPL-2.0

import Logger from "@digitalis/log";

import type { Schemas } from "./client";

const log = Logger.getLogger(__filename);

const SESSION_KEY = "lichtblick.organization.session";
const LOGGED_OUT_KEY = "digitalis.organization.loggedOut";

/** Of this tab. Another tab can sign in or out meanwhile, which changes the saved session. */
let accountId: string | undefined;

function setAccount(apiUrl: string, session: Schemas["CurrentSession"] | undefined): void {
  accountId = session ? `${apiUrl} ${session.user.id}` : undefined;
}

/**
 * The last session confirmed by the API. Starting from it keeps the app on the account's layouts
 * while the API is slow or unreachable: without it the layout manager would start on the local
 * namespace, and whatever it created there would later be imported as "(local)" copies.
 */
export function readCachedSession(apiUrl: string): Schemas["CurrentSession"] | undefined {
  try {
    const cached = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as {
      apiUrl: string;
      session: Schemas["CurrentSession"];
    } | null;
    const session = cached?.apiUrl === apiUrl ? cached.session : undefined;
    setAccount(apiUrl, session);
    return session;
  } catch {
    return undefined;
  }
}

export function writeCachedSession(
  apiUrl: string,
  session: Schemas["CurrentSession"] | undefined,
): void {
  setAccount(apiUrl, session);
  try {
    if (session) {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ apiUrl, session }) ?? "");
    } else {
      localStorage.removeItem(SESSION_KEY);
    }
  } catch (error) {
    log.warn("Could not save the organization session", error);
  }
}

/**
 * How to log in, if the API's last answer was that nobody is logged in and only the user can change
 * that. The app then starts without waiting for the same answer again.
 */
export function readLoggedOut(apiUrl: string): Schemas["OidcConfiguration"] | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(LOGGED_OUT_KEY) ?? "null") as {
      apiUrl: string;
      oidc: Schemas["OidcConfiguration"];
    } | null;
    return saved?.apiUrl === apiUrl ? saved.oidc : undefined;
  } catch {
    return undefined;
  }
}

export function writeLoggedOut(
  apiUrl: string,
  oidc: Schemas["OidcConfiguration"] | undefined,
): void {
  try {
    if (oidc && oidc.silentLogin !== true) {
      localStorage.setItem(LOGGED_OUT_KEY, JSON.stringify({ apiUrl, oidc }) ?? "");
    } else {
      localStorage.removeItem(LOGGED_OUT_KEY);
    }
  } catch (error) {
    log.warn("Could not save that nobody is logged in", error);
  }
}

/** Who is signed in in this tab, also while the API can't be reached; undefined without an account. */
export function cachedAccountId(): string | undefined {
  return accountId;
}
