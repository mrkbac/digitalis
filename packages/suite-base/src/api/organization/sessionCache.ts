// SPDX-License-Identifier: MPL-2.0

import Logger from "@digitalis/log";

import type { Schemas } from "./client";

const log = Logger.getLogger(__filename);

const SESSION_KEY = "lichtblick.organization.session";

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

/** Who is signed in in this tab, also while the API can't be reached; undefined without an account. */
export function cachedAccountId(): string | undefined {
  return accountId;
}
