// SPDX-License-Identifier: MPL-2.0

import { useState } from "react";

import { WorkspaceContextStore } from "@digitalis/suite-base/context/Workspace/WorkspaceContext";

import { AppSettingsTab } from "./types";

/**
 * The tab to show. Each request to open the dialog is a new store object, so a request while
 * the dialog is already open switches to its tab, even when it names the same tab as before.
 */
export function useActiveTab(
  request: WorkspaceContextStore["dialogs"]["preferences"],
  fixedTab?: AppSettingsTab,
): [AppSettingsTab, (tab: AppSettingsTab) => void] {
  const [activeTab, setActiveTab] = useState<AppSettingsTab>(
    fixedTab ?? request.initialTab ?? "general",
  );
  const [lastRequest, setLastRequest] = useState(request);
  if (request !== lastRequest) {
    setLastRequest(request);
    setActiveTab(request.initialTab ?? "general");
  }
  return [activeTab, setActiveTab];
}
