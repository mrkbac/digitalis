// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import {
  OrganizationApiClient,
  OrganizationApiError,
  Schemas,
  revisionETag,
} from "@digitalis/suite-base/api/organization/client";
import { LOCAL_STORAGE_SYNCED_SETTINGS } from "@digitalis/suite-base/constants/browserStorageKeys";
import { IAppConfiguration } from "@digitalis/suite-base/context/AppConfigurationContext";

import { SYNCED_SETTING_KEYS, Settings, mergeSettings } from "./mergeSettings";

/** Another device can save between our read and our write; more often than this is not a coincidence. */
const MAX_ATTEMPTS = 3;

/**
 * Brings the settings of this device and the account together once. Nothing changes on this device
 * if the server can't be reached or refuses the change; its settings stay as they are and are
 * compared again next time.
 */
export async function syncSettings({
  client,
  appConfiguration,
  canWrite,
}: {
  client: OrganizationApiClient;
  appConfiguration: IAppConfiguration;
  canWrite: boolean;
}): Promise<void> {
  const { data, error, response } = await client.GET("/v1/me/settings");
  if (!data) {
    throw new OrganizationApiError(response, error);
  }
  const base = readBase();
  const local = readLocal(appConfiguration);

  let remote = data;
  let merged = mergeSettings(base, local, remote.values);
  if (canWrite) {
    for (let attempt = 1; !_.isEqual(merged, pickSynced(remote.values)); attempt++) {
      const result = await saveSettings(client, remote, merged);
      remote = result.settings;
      if (result.isSaved) {
        break;
      }
      if (attempt === MAX_ATTEMPTS) {
        throw new Error("The settings keep changing on another device");
      }
      merged = mergeSettings(base, local, remote.values);
    }
  }

  for (const key of SYNCED_SETTING_KEYS) {
    // A setting changed while the request ran keeps its new value; the next sync uploads it.
    if (merged[key] !== local[key] && readLocal(appConfiguration)[key] === local[key]) {
      await appConfiguration.set(key, merged[key]);
    }
  }
  localStorage.setItem(
    LOCAL_STORAGE_SYNCED_SETTINGS,
    JSON.stringify(pickSynced(remote.values)) ?? "{}",
  );
}

async function saveSettings(
  client: OrganizationApiClient,
  current: Schemas["Settings"],
  merged: Settings,
): Promise<{ isSaved: boolean; settings: Schemas["Settings"] }> {
  const { data, error, response } = await client.PUT("/v1/me/settings", {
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

function pickSynced(values: Settings): Settings {
  return _.pick(values, SYNCED_SETTING_KEYS);
}

function readLocal(appConfiguration: IAppConfiguration): Settings {
  return Object.fromEntries(
    SYNCED_SETTING_KEYS.map((key) => [key, appConfiguration.get(key)]),
  ) as Settings;
}

function readBase(): Settings | undefined {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_STORAGE_SYNCED_SETTINGS) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
}
