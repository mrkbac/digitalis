// SPDX-License-Identifier: MPL-2.0

import { APP_CONFIG } from "@digitalis/suite-base/constants/config";

const app = APP_CONFIG.productName;

/** Imported by the lazy crash report setting, not by `index.ts`, whose texts load when the app starts. */
export const crashReports = {
  label: "Send crash reports",
  description: `When ${app} crashes, tell its developers the type of error, where in the code it happened, the app version, your browser and your system. Reports never hold your data, topic names, file names or addresses.`,
  show: "Show what is sent",
  hide: "Hide report",
  example: "Nothing has crashed in this tab. A report looks like this:",
  notSent: "The last crash in this tab. It was not sent:",
  sendAttempted: `The last crash in this tab. ${app} tried to send it:`,
  requestLog: `As with any request, the server can log your IP address and browser details. ${app}'s own server keeps them for up to 7 days.`,
};
