/** @vitest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import { createOrganizationApiClient } from "@digitalis/suite-base/api/organization/client";
import {
  ENDPOINTS_SETTING,
  INSTRUCTIONS_SETTING,
  KEY_SETTING,
  PROMPTS_SETTING,
  ZDR_SETTING,
} from "@digitalis/suite-base/components/AgentChat/settingKeys";
import { LOCAL_STORAGE_SYNCED_SETTINGS } from "@digitalis/suite-base/constants/browserStorageKeys";
import { AppConfigurationValue } from "@digitalis/suite-base/context/AppConfigurationContext";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";

import { syncSettings } from "./syncSettings";

type Values = Record<string, string | number | boolean>;

/** The settings endpoint of one account. */
function fakeAccount(values: Values = {}) {
  const account = { values, revision: 0, writes: 0, beforeWrite: () => {} };
  const reply = (status: number, extra: object = {}) =>
    new Response(JSON.stringify({ revision: account.revision, values: account.values, ...extra }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  globalThis.fetch = (async (request: Request) => {
    if (request.method === "GET") {
      return reply(200);
    }
    account.beforeWrite();
    if (request.headers.get("If-Match") !== `"${account.revision}"`) {
      return reply(412, { current: { revision: account.revision, values: account.values } });
    }
    account.values = ((await request.json()) as { values: Values }).values;
    account.revision++;
    account.writes++;
    return reply(200);
  }) as typeof fetch;
  return account;
}

/** A browser with its own settings and its own memory of the last sync. */
function device(values: [string, AppConfigurationValue][] = [], { canWrite = true } = {}) {
  const appConfiguration = makeMockAppConfiguration(values);
  let base: string | null = null;
  return {
    appConfiguration,
    sync: async () => {
      localStorage.clear();
      if (base != undefined) {
        localStorage.setItem(LOCAL_STORAGE_SYNCED_SETTINGS, base);
      }
      const client = createOrganizationApiClient("https://api.example.com", async () => "token");
      await syncSettings({ client, appConfiguration, canWrite });
      base = localStorage.getItem(LOCAL_STORAGE_SYNCED_SETTINGS);
    },
  };
}

describe("syncSettings", () => {
  it("brings changed and reset settings to the other device", async () => {
    fakeAccount();
    const laptop = device([[AppSetting.TIMEZONE, "UTC"]]);
    const phone = device();
    await laptop.sync();
    await phone.sync();
    expect(phone.appConfiguration.get(AppSetting.TIMEZONE)).toBe("UTC");

    await phone.appConfiguration.set(AppSetting.TIMEZONE, undefined);
    await phone.appConfiguration.set(AppSetting.COLOR_SCHEME, "dark");
    await phone.sync();
    await laptop.sync();
    expect(laptop.appConfiguration.get(AppSetting.TIMEZONE)).toBeUndefined();
    expect(laptop.appConfiguration.get(AppSetting.COLOR_SCHEME)).toBe("dark");
  });

  it("never uploads keys, permissions or device settings", async () => {
    const account = fakeAccount();
    await device([
      [KEY_SETTING, "secret"],
      [ENDPOINTS_SETTING, '[{"key":"secret"}]'],
      ["agent.alwaysAllow", '["tool"]'],
      ["agent.notifyWhenDone", true],
      [AppSetting.EXTENSION_SANDBOX, false],
      [AppSetting.COMPACT_PANELS, true],
      [AppSetting.MESSAGE_RATE, 10],
      [AppSetting.DEFAULT_STEP_SIZE, 50],
    ]).sync();
    expect(account.values).toEqual({ [AppSetting.DEFAULT_STEP_SIZE]: 50 });
  });

  it("combines the settings of a new device with the account's on the first sign-in", async () => {
    const account = fakeAccount({
      [AppSetting.TIMEZONE]: "UTC",
      [PROMPTS_SETTING]: '["a","b"]',
      [INSTRUCTIONS_SETTING]: "Be brief.",
      [ZDR_SETTING]: false,
    });
    const laptop = device([
      [AppSetting.TIMEZONE, "Europe/Berlin"],
      [AppSetting.DEFAULT_STEP_SIZE, 50],
      [PROMPTS_SETTING, '["b","c"]'],
      [INSTRUCTIONS_SETTING, "Use metres."],
      [ZDR_SETTING, true],
    ]);
    await laptop.sync();
    const expected = {
      [AppSetting.TIMEZONE]: "UTC",
      [AppSetting.DEFAULT_STEP_SIZE]: 50,
      [PROMPTS_SETTING]: '["a","b","c"]',
      [INSTRUCTIONS_SETTING]: "Be brief.\n\nUse metres.",
      [ZDR_SETTING]: true,
    };
    expect(account.values).toEqual(expected);
    for (const [key, value] of Object.entries(expected)) {
      expect(laptop.appConfiguration.get(key)).toBe(value);
    }
  });

  it("keeps this device's change when both changed a setting, and list edits of both", async () => {
    fakeAccount({ [AppSetting.TIMEZONE]: "UTC", [PROMPTS_SETTING]: '["a","b"]' });
    const [laptop, phone] = [device(), device()];
    await laptop.sync();
    await phone.sync();
    await phone.appConfiguration.set(AppSetting.TIMEZONE, "Asia/Tokyo");
    await phone.appConfiguration.set(PROMPTS_SETTING, '["b"]');
    await laptop.appConfiguration.set(AppSetting.TIMEZONE, "Europe/Berlin");
    await laptop.appConfiguration.set(PROMPTS_SETTING, '["a","b","c"]');
    await phone.sync();
    await laptop.sync();
    expect(laptop.appConfiguration.get(AppSetting.TIMEZONE)).toBe("Europe/Berlin");
    expect(laptop.appConfiguration.get(PROMPTS_SETTING)).toBe('["b","c"]');
  });

  it("merges again when another device saves in between, and keeps settings it doesn't know", async () => {
    const account = fakeAccount({ "from.newer.version": 1 });
    account.beforeWrite = () => {
      account.beforeWrite = () => {};
      account.values = { ...account.values, [AppSetting.COLOR_SCHEME]: "dark" };
      account.revision++;
    };
    const laptop = device([[AppSetting.TIMEZONE, "UTC"]]);
    await laptop.sync();
    expect(account.values).toEqual({
      "from.newer.version": 1,
      [AppSetting.COLOR_SCHEME]: "dark",
      [AppSetting.TIMEZONE]: "UTC",
    });
    expect(laptop.appConfiguration.get(AppSetting.COLOR_SCHEME)).toBe("dark");
    await laptop.sync();
    expect(account.writes).toBe(1);
  });

  it("changes nothing on the device while the server fails, and catches up later", async () => {
    const laptop = device([[AppSetting.TIMEZONE, "UTC"]]);
    globalThis.fetch = async () => {
      throw new TypeError("offline");
    };
    await expect(laptop.sync()).rejects.toThrow("offline");
    expect(laptop.appConfiguration.get(AppSetting.TIMEZONE)).toBe("UTC");
    const account = fakeAccount();
    await laptop.sync();
    expect(account.values).toEqual({ [AppSetting.TIMEZONE]: "UTC" });
  });

  it("only reads with read-only access and keeps local changes", async () => {
    const account = fakeAccount({ [AppSetting.TIMEZONE]: "UTC" });
    const preview = device([], { canWrite: false });
    await preview.sync();
    expect(preview.appConfiguration.get(AppSetting.TIMEZONE)).toBe("UTC");
    await preview.appConfiguration.set(AppSetting.TIMEZONE, "Asia/Tokyo");
    account.values = { [AppSetting.TIMEZONE]: "Europe/Berlin", [AppSetting.COLOR_SCHEME]: "dark" };
    await preview.sync();
    await preview.sync();
    expect(preview.appConfiguration.get(AppSetting.TIMEZONE)).toBe("Asia/Tokyo");
    expect(preview.appConfiguration.get(AppSetting.COLOR_SCHEME)).toBe("dark");
    expect(account.writes).toBe(0);
  });

  it("doesn't carry the settings of the previous account into the next one", async () => {
    fakeAccount({ [INSTRUCTIONS_SETTING]: "Private to A" });
    const shared = device();
    await shared.sync();
    const accountB = fakeAccount({ [AppSetting.COLOR_SCHEME]: "light" });
    await shared.sync();
    expect(accountB.values).toEqual({ [AppSetting.COLOR_SCHEME]: "light" });
    expect(shared.appConfiguration.get(INSTRUCTIONS_SETTING)).toBeUndefined();
  });
});
