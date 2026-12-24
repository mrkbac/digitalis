// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useEffect } from "react";

import { useOnline, useVisibilityState } from "@digitalis/hooks";
import Logger from "@digitalis/log";
import { OrganizationApiClient, Schemas } from "@digitalis/suite-base/api/organization/client";
import { getAccessToken } from "@digitalis/suite-base/api/organization/oidc";
import { useAppConfiguration } from "@digitalis/suite-base/context/AppConfigurationContext";

import { SYNCED_SETTING_KEYS } from "./mergeSettings";
import { syncSettings } from "./syncSettings";

const log = Logger.getLogger(__filename);

const LOCK_NAME = "digitalis-settings-sync";
const CHANGE_DELAY_MS = 1000;

/**
 * Keeps the settings of this device and the account in sync: when the app starts, whenever its tab
 * is shown again or gets back online, and shortly after a setting changes.
 */
export default function SettingsSync({
  client,
  personal: { permissions },
  userId,
}: {
  client: OrganizationApiClient;
  personal: Schemas["PersonalSpace"];
  userId: string;
}): undefined {
  const appConfiguration = useAppConfiguration();
  const online = useOnline();
  const visible = useVisibilityState() === "visible";
  const canRead = permissions.includes("settings:read");
  const canWrite = permissions.includes("settings:write");

  useEffect(() => {
    if (!canRead || !online || !visible) {
      return;
    }
    const sync = () => {
      const run = async () => {
        await syncSettings({ client, getAccessToken, userId, appConfiguration, canWrite });
      };
      // Tabs share the settings, so they take turns.
      const done = "locks" in navigator ? navigator.locks.request(LOCK_NAME, run) : run();
      done.catch((error: unknown) => {
        log.warn("Settings were not synced", error);
      });
    };
    const syncSoon = _.debounce(sync, CHANGE_DELAY_MS);

    sync();
    for (const key of SYNCED_SETTING_KEYS) {
      appConfiguration.addChangeListener(key, syncSoon);
    }
    return () => {
      for (const key of SYNCED_SETTING_KEYS) {
        appConfiguration.removeChangeListener(key, syncSoon);
      }
      // A change made just before the tab is hidden still gets uploaded.
      syncSoon.flush();
    };
  }, [appConfiguration, canRead, canWrite, client, online, userId, visible]);
}
