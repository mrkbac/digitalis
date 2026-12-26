// SPDX-License-Identifier: MPL-2.0

import Logger from "@digitalis/log";

import type { Schemas } from "./client";

const log = Logger.getLogger(__filename);

const SESSION_KEY = "lichtblick.organization.session";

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
    return cached?.apiUrl === apiUrl ? cached.session : undefined;
  } catch {
    return undefined;
  }
}

export function writeCachedSession(
  apiUrl: string,
  session: Schemas["CurrentSession"] | undefined,
): void {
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

/** Who is signed in, also while the API can't be reached; undefined without an account. */
export function cachedAccountId(): string | undefined {
  try {
    const cached = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as {
      apiUrl: string;
      session: Schemas["CurrentSession"];
    } | null;
    return cached ? `${cached.apiUrl} ${cached.session.user.id}` : undefined;
  } catch {
    return undefined;
  }
}
