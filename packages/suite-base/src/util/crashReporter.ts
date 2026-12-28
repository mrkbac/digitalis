// SPDX-License-Identifier: MPL-2.0

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import {
  LOCAL_STORAGE_APP_CONFIGURATION,
  SESSION_STORAGE_LAST_CRASH,
} from "@digitalis/suite-base/constants/browserStorageKeys";
import { APP_CONFIG } from "@digitalis/suite-base/constants/config";

import { CrashReport, CrashSource, createCrashReport } from "./crashReport";

/** A crash can repeat on every frame, so each one is sent once and a page load has a limit. */
const MAX_REPORTS_PER_PAGE = 10;
const sent = new Set<string>();

export type LastCrash = {
  report: CrashReport;
  /** The app tried to. Whether it arrived isn't known: a reload can hide the answer. */
  isSendAttempted: boolean;
};

/**
 * Keeps the crash in this tab, for Settings to show, and sends it if the user turned crash reports
 * on. Never throws: a crash in here would report itself.
 */
export async function reportCrash(source: CrashSource, error: unknown): Promise<void> {
  try {
    const report = createCrashReport(source, error, APP_CONFIG.version);
    if (!report) {
      return;
    }
    const body = JSON.stringify(report) ?? "";
    const isRepeated = sent.has(body);
    const canSend = isTurnedOn() && (isRepeated || sent.size < MAX_REPORTS_PER_PAGE);
    storeLastCrash({ report, isSendAttempted: isRepeated || canSend });
    if (!canSend || isRepeated) {
      return;
    }
    sent.add(body);
    await fetch(`${APP_CONFIG.apiUrl!.replace(/\/+$/, "")}/v1/crash-reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      credentials: "omit",
      // The app's URL can name a data source
      referrerPolicy: "no-referrer",
      // Many people reload right after a crash
      keepalive: true,
    });
  } catch (err: unknown) {
    console.warn("Crash report failed", err);
  }
}

export function readLastCrash(): LastCrash | undefined {
  try {
    const json = sessionStorage.getItem(SESSION_STORAGE_LAST_CRASH);
    return json != undefined ? (JSON.parse(json) as LastCrash) : undefined;
  } catch {
    return undefined;
  }
}

function storeLastCrash(crash: LastCrash) {
  sessionStorage.setItem(SESSION_STORAGE_LAST_CRASH, JSON.stringify(crash) ?? "");
}

/** Read from storage, not from React: the app may have crashed before it rendered. */
function isTurnedOn(): boolean {
  return (
    Boolean(APP_CONFIG.apiUrl) &&
    localStorage.getItem(LOCAL_STORAGE_APP_CONFIGURATION + AppSetting.CRASH_REPORTS) === "true"
  );
}
