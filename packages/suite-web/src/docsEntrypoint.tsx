// SPDX-License-Identifier: MPL-2.0

import { hydrateRoot } from "react-dom/client";

import {
  PanelGuideSite,
  loadSiteEntries,
  slugFromPath,
} from "@digitalis/suite-base/components/PanelDocs/PanelGuideSite";
import { initI18n } from "@digitalis/suite-base/i18n";

/** Hydrates a pre-rendered panel guide page (see staticDocs.build.tsx). */
async function main(): Promise<void> {
  await initI18n();
  const entries = await loadSiteEntries();
  hydrateRoot(
    document.getElementById("root")!,
    <PanelGuideSite entries={entries} slug={slugFromPath(window.location.pathname)} />,
  );
}

void main();
