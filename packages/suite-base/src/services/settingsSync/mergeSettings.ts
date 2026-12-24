// SPDX-License-Identifier: MPL-2.0

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import {
  INSTRUCTIONS_SETTING,
  MODEL_SETTING,
  PROMPTS_SETTING,
  parseStringList,
} from "@digitalis/suite-base/components/AgentChat/settingKeys";

type SettingValue = string | number | boolean;
export type Settings = Readonly<Partial<Record<string, SettingValue>>>;

/** Picks a value when the account (`remote`) and this device (`local`) changed a setting differently. */
type Resolve = (values: {
  base: SettingValue | undefined;
  local: SettingValue;
  remote: SettingValue;
  /** The one to use if only one can stay. */
  preferred: SettingValue;
}) => SettingValue;

const pickPreferred: Resolve = ({ preferred }) => preferred;

const keepBothTexts: Resolve = ({ local, remote }) => {
  const [localText, remoteText] = [String(local), String(remote)];
  if (remoteText.includes(localText)) {
    return remoteText;
  }
  return localText.includes(remoteText) ? localText : `${remoteText}\n\n${localText}`;
};

const mergeLists: Resolve = ({ base, local, remote, preferred }) => {
  const [before, here, there] = [base, local, remote].map((json) =>
    parseStringList(json == undefined ? undefined : String(json)),
  ) as [string[], string[], string[]];
  // An entry that was there before and is missing on one side was removed there.
  const isRemoved = (entry: string) =>
    before.includes(entry) && !(here.includes(entry) && there.includes(entry));
  const entries = preferred === local ? [...here, ...there] : [...there, ...here];
  return JSON.stringify([...new Set(entries)].filter((entry) => !isRemoved(entry))) ?? "[]";
};

/**
 * The settings that follow the user. Everything else stays on the device: API keys and servers with
 * keys, permissions given on a device (tools that run without asking, notifications, the extension
 * sandbox), zero data retention (another device must not be able to turn it off), and what depends on the device (compact panels, message rate, debugging).
 */
const SYNCED_SETTINGS = new Map<string, { type: "string" | "number"; resolve: Resolve }>([
  [AppSetting.COLOR_SCHEME, { type: "string", resolve: pickPreferred }],
  [AppSetting.TIMEZONE, { type: "string", resolve: pickPreferred }],
  [AppSetting.TIME_FORMAT, { type: "string", resolve: pickPreferred }],
  [AppSetting.DEFAULT_STEP_SIZE, { type: "number", resolve: pickPreferred }],
  [AppSetting.PLAYBACK_PREVIEW_TOPIC, { type: "string", resolve: pickPreferred }],
  [MODEL_SETTING, { type: "string", resolve: pickPreferred }],
  [PROMPTS_SETTING, { type: "string", resolve: mergeLists }],
  [INSTRUCTIONS_SETTING, { type: "string", resolve: keepBothTexts }],
]);

export const SYNCED_SETTING_KEYS: readonly string[] = [...SYNCED_SETTINGS.keys()];

/** Only the synced settings, and only values the app can use. */
export function pickSynced(values: Readonly<Record<string, unknown>>): Settings {
  const picked: Partial<Record<string, SettingValue>> = {};
  for (const [key, { type }] of SYNCED_SETTINGS) {
    const value = values[key];
    if ((typeof value === "string" || typeof value === "number") && typeof value === type) {
      picked[key] = value;
    }
  }
  return picked;
}

/**
 * Three-way merge of the synced settings. `base` is what the account had when this device last
 * synced; without it (first sign-in here) the account wins over this device, afterwards a change
 * made on this device wins. Lists and texts keep what both sides added.
 */
export function mergeSettings(
  base: Settings | undefined,
  local: Settings,
  remote: Settings,
): Settings {
  const merged: Partial<Record<string, SettingValue>> = {};
  for (const [key, { resolve }] of SYNCED_SETTINGS) {
    const value = mergeValue(base?.[key], local[key], remote[key], {
      isFirstSync: base == undefined,
      resolve,
    });
    if (value != undefined) {
      merged[key] = value;
    }
  }
  return merged;
}

function mergeValue(
  base: SettingValue | undefined,
  local: SettingValue | undefined,
  remote: SettingValue | undefined,
  { isFirstSync, resolve }: { isFirstSync: boolean; resolve: Resolve },
): SettingValue | undefined {
  if (local === base) {
    return remote;
  }
  if (remote === base) {
    return local;
  }
  // Changed on both sides. A changed value wins over a removed one.
  if (local == undefined || remote == undefined || local === remote) {
    return local ?? remote;
  }
  return resolve({ base, local, remote, preferred: isFirstSync ? remote : local });
}
