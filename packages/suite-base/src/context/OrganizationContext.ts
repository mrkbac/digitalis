// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { createContext, useContext, useEffect, useMemo, useState } from "react";

import Logger from "@digitalis/log";
import { OrganizationLayoutStorage } from "@digitalis/suite-base/api/organization/OrganizationLayoutStorage";
import {
  OrganizationApiClient,
  Schemas,
  createOrganizationApiClient,
  fetchCurrentSession,
} from "@digitalis/suite-base/api/organization/client";
import {
  getAccessToken,
  logout,
  startLogin,
  startSilentLogin,
} from "@digitalis/suite-base/api/organization/oidc";
import { toError } from "@digitalis/suite-base/util/toError";

const log = Logger.getLogger(__filename);

export type OrganizationState =
  /** No organization API is configured. */
  | { status: "disabled" }
  | { status: "loading" }
  /** `login` is undefined when the embedding page provides the token. */
  | { status: "unauthenticated"; login: (() => Promise<void>) | undefined }
  | {
      status: "authenticated";
      session: Schemas["CurrentSession"];
      client: OrganizationApiClient;
      storage: OrganizationLayoutStorage;
      logout: () => void;
    }
  /** The API could not be reached; the app works local-only. */
  | { status: "unavailable"; error: Error };

const OrganizationContext = createContext<OrganizationState>({ status: "disabled" });
OrganizationContext.displayName = "OrganizationContext";

export const OrganizationProvider = OrganizationContext.Provider;

export function useOrganization(): OrganizationState {
  return useContext(OrganizationContext);
}

const SESSION_KEY = "lichtblick.organization.session";

/**
 * The last session confirmed by the API. Starting from it keeps the app on the account's layouts
 * while the API is slow or unreachable: without it the layout manager would start on the local
 * namespace, and whatever it created there would later be imported as "(local)" copies.
 */
function readCachedSession(apiUrl: string): Schemas["CurrentSession"] | undefined {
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

function writeCachedSession(apiUrl: string, session: Schemas["CurrentSession"] | undefined): void {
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

/** Loads the current session from the organization API at `apiUrl`, if one is configured. */
export function useOrganizationSession(apiUrl: string | undefined): OrganizationState {
  const client = useMemo(
    () => (apiUrl ? createOrganizationApiClient(apiUrl, getAccessToken) : undefined),
    [apiUrl],
  );
  const [state, setState] = useState<OrganizationState>(() => {
    if (!client || !apiUrl) {
      return { status: "disabled" };
    }
    const cached = readCachedSession(apiUrl);
    return cached ? authenticated(client, apiUrl, cached) : { status: "loading" };
  });

  // Counts the tries after the first one failed, see useRetryWhenReachable.
  const [retries, setRetries] = useState(0);
  useRetryWhenReachable(state.status, setRetries);

  useEffect(() => {
    if (!client || !apiUrl) {
      return;
    }
    // Set once someone may be working in the app: a late answer must not leave the page or swap
    // the layouts then. While the status is "loading" the app isn't shown yet.
    let isInUse = retries > 0;
    const controller = new AbortController();
    let cameOnline = false;
    window.addEventListener(
      "online",
      () => {
        cameOnline = true;
      },
      { signal: controller.signal },
    );
    void (async () => {
      try {
        const result = await fetchCurrentSession(client).catch(async (error: unknown) => {
          // Back online while this request was already failing: ask once more
          if (cameOnline && !controller.signal.aborted) {
            isInUse ||= readCachedSession(apiUrl) != undefined;
            return await fetchCurrentSession(client);
          }
          throw error;
        });
        if (controller.signal.aborted) {
          return;
        }
        if (result.status === "authenticated") {
          writeCachedSession(apiUrl, result.session);
          if (isInUse) {
            // Loading the page again, whenever the user chooses to log in, starts on the session
            // just saved. An app that already runs on a saved session keeps that until then.
            setState((previous) =>
              previous.status === "authenticated"
                ? previous
                : {
                    status: "unauthenticated",
                    login: async () => {
                      window.location.reload();
                    },
                  },
            );
            return;
          }
          // Same session as the cached one: keep the storage, so the layout manager isn't rebuilt.
          setState((previous) =>
            previous.status === "authenticated" && _.isEqual(previous.session, result.session)
              ? previous
              : authenticated(client, apiUrl, result.session),
          );
        } else {
          writeCachedSession(apiUrl, undefined);
          const { oidc } = result;
          const isDone =
            oidc != undefined &&
            !isInUse &&
            (await startSilentLogin(oidc, controller.signal).catch((error: unknown) => {
              if (controller.signal.aborted) {
                return true;
              }
              log.warn("Silent login failed", error);
              return false;
            }));
          if (isDone) {
            return;
          }
          setState({
            status: "unauthenticated",
            login: oidc
              ? async () => {
                  await startLogin(oidc);
                }
              : undefined,
          });
        }
      } catch (error) {
        log.warn("Organization API unavailable", error);
        if (controller.signal.aborted) {
          return;
        }
        // Offline or a server error says nothing about the login: stay on the cached session.
        setState((previous) =>
          previous.status === "authenticated"
            ? previous
            : { status: "unavailable", error: toError(error) },
        );
      }
    })();
    return () => {
      controller.abort();
    };
  }, [client, apiUrl, retries]);

  return state;
}

/**
 * While the API is unavailable, asks for another try when the browser is back online, or when the
 * tab is shown again: a network without internet access counts as online the whole time.
 */
function useRetryWhenReachable(
  status: OrganizationState["status"],
  setRetries: React.Dispatch<React.SetStateAction<number>>,
): void {
  useEffect(() => {
    if (status !== "unavailable") {
      return;
    }
    const retry = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        setRetries((previous) => previous + 1);
      }
    };
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", retry);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", retry);
    };
  }, [status, setRetries]);
}

function authenticated(
  client: OrganizationApiClient,
  apiUrl: string,
  session: Schemas["CurrentSession"],
): OrganizationState {
  return {
    status: "authenticated",
    session,
    client,
    storage: new OrganizationLayoutStorage(client, session),
    logout: () => {
      writeCachedSession(apiUrl, undefined);
      logout();
    },
  };
}
