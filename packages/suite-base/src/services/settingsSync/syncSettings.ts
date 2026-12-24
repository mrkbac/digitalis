// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import {
  GetAccessToken,
  OrganizationApiClient,
  OrganizationApiError,
  Schemas,
  revisionETag,
} from "@digitalis/suite-base/api/organization/client";
import { LOCAL_STORAGE_SYNCED_SETTINGS } from "@digitalis/suite-base/constants/browserStorageKeys";
import { IAppConfiguration } from "@digitalis/suite-base/context/AppConfigurationContext";

import { SYNCED_SETTING_KEYS, Settings, mergeSettings, pickSynced } from "./mergeSettings";

/** Another device can save between our read and our write; more often than this is not a coincidence. */
const MAX_ATTEMPTS = 3;

/** What this browser keeps per account, so settings never move from one account to another. */
type SyncState = {
  /** The account the settings of the app belong to now. */
  userId: string;
  accounts: Partial<Record<string, AccountState>>;
};
type AccountState = {
  /** The account's settings when this device last synced them. Undefined before the first sync. */
  base?: Settings;
  /** The settings of the app when another account took over, with changes not uploaded yet. */
  local?: Settings;
};

/**
 * Brings the settings of this device and the account `userId` together once. If the server can't be
 * reached or refuses the change, the settings stay as they are and are compared again next time.
 */
export async function syncSettings({
  client,
  getAccessToken,
  userId,
  appConfiguration,
  canWrite,
}: {
  client: OrganizationApiClient;
  getAccessToken: GetAccessToken;
  userId: string;
  appConfiguration: IAppConfiguration;
  canWrite: boolean;
}): Promise<void> {
  // Even if this sync fails, changes made from now on belong to this account.
  if (!readState()) {
    writeState({ userId, accounts: {} });
  }
  // Another tab may sign in to another account at any time, so one checked token serves the whole
  // sync.
  const headers = await authorizeAs(userId, client, getAccessToken);
  await switchAccount(userId, appConfiguration);

  const base = readState()?.accounts[userId]?.base;
  const local = readLocal(appConfiguration);
  const { data, error, response } = await client.GET("/v1/me/settings", { headers });
  if (!data) {
    throw new OrganizationApiError(response, error);
  }

  let remote = data;
  let merged = mergeSettings(base, local, readRemote(remote, base));
  if (canWrite) {
    for (
      let attempt = 1;
      !_.isEqual(merged, _.pick(remote.values, SYNCED_SETTING_KEYS));
      attempt++
    ) {
      const result = await saveSettings(client, headers, remote, merged);
      remote = result.settings;
      if (result.isSaved) {
        break;
      }
      if (attempt === MAX_ATTEMPTS) {
        throw new Error("The settings keep changing on another device");
      }
      merged = mergeSettings(base, local, readRemote(remote, base));
    }
  }

  // A setting changed while the requests ran keeps its new value; the next sync uploads it.
  await applySettings(appConfiguration, local, merged);
  writeState({
    userId,
    accounts: { ...readState()?.accounts, [userId]: { base: readRemote(remote, base) } },
  });
}

/** Headers with the current access token. Rejects if it belongs to another account than `userId`. */
async function authorizeAs(
  userId: string,
  client: OrganizationApiClient,
  getAccessToken: GetAccessToken,
): Promise<{ Authorization: string }> {
  const token = await getAccessToken();
  if (token == undefined) {
    throw new Error("Not signed in");
  }
  const headers = { Authorization: `Bearer ${token}` };
  const { data, error, response } = await client.GET("/v1/me", { headers });
  if (!data) {
    throw new OrganizationApiError(response, error);
  }
  if (data.user.id !== userId) {
    throw new Error("Another account signed in");
  }
  return headers;
}

/**
 * If another account used this browser last, puts its settings aside and brings back the ones of
 * `userId`. The settings from before the first sign-in belong to the first account.
 */
async function switchAccount(userId: string, appConfiguration: IAppConfiguration): Promise<void> {
  const state = readState();
  if (!state || state.userId === userId) {
    return;
  }
  const previous = readLocal(appConfiguration);
  const { base, local = {} } = state.accounts[userId] ?? { base: {} };
  await applySettings(appConfiguration, previous, local);
  writeState({
    userId,
    accounts: {
      ...state.accounts,
      [state.userId]: { ...state.accounts[state.userId], local: previous },
      [userId]: { base },
    },
  });
}

/** Changes the settings from `from` to `to`, except those that are no longer as in `from`. */
async function applySettings(
  appConfiguration: IAppConfiguration,
  from: Settings,
  to: Settings,
): Promise<void> {
  for (const key of SYNCED_SETTING_KEYS) {
    if (to[key] !== from[key] && readLocal(appConfiguration)[key] === from[key]) {
      await appConfiguration.set(key, to[key]);
    }
  }
}

async function saveSettings(
  client: OrganizationApiClient,
  headers: { Authorization: string },
  current: Schemas["Settings"],
  merged: Settings,
): Promise<{ isSaved: boolean; settings: Schemas["Settings"] }> {
  const { data, error, response } = await client.PUT("/v1/me/settings", {
    headers,
    params: { header: { "If-Match": revisionETag(current.revision) } },
    // Settings this version doesn't know, saved by a newer one, are sent back unchanged.
    body: {
      values: { ..._.omit(current.values, SYNCED_SETTING_KEYS), ...merged },
    },
  });
  if (data) {
    return { isSaved: true, settings: data };
  }
  if (response.status === 412 && "current" in error) {
    return { isSaved: false, settings: error.current };
  }
  throw new OrganizationApiError(response, error);
}

/** The account's settings. A value the app can't use counts as not changed since `base`. */
function readRemote({ values }: Schemas["Settings"], base: Settings | undefined): Settings {
  const usable = pickSynced(values);
  const unusable = SYNCED_SETTING_KEYS.filter((key) => key in values && !(key in usable));
  return { ...usable, ..._.pick(base, unusable) };
}

function readLocal(appConfiguration: IAppConfiguration): Settings {
  return pickSynced(
    Object.fromEntries(SYNCED_SETTING_KEYS.map((key) => [key, appConfiguration.get(key)])),
  );
}

function readState(): SyncState | undefined {
  try {
    const state: unknown = JSON.parse(
      localStorage.getItem(LOCAL_STORAGE_SYNCED_SETTINGS) ?? "null",
    );
    // Anything else, such as the plain baseline of preview builds, counts as never synced.
    return _.isPlainObject(state) &&
      typeof (state as SyncState).userId === "string" &&
      _.isPlainObject((state as SyncState).accounts)
      ? (state as SyncState)
      : undefined;
  } catch {
    return undefined;
  }
}

function writeState(state: SyncState): void {
  localStorage.setItem(LOCAL_STORAGE_SYNCED_SETTINGS, JSON.stringify(state) ?? "");
}
