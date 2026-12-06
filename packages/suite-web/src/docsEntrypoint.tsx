// SPDX-License-Identifier: MPL-2.0

import { hydrateRoot } from "react-dom/client";

/** Hydrates a pre-rendered panel guide page (see staticDocs.build.tsx); entrypoint.tsx loads it. */
async function main(): Promise<void> {
  // The app's startup chunk (index.tsx), which the guide's code builds on.
  const { initI18n, loadPanelGuide } = await import(
    /* webpackChunkName: "startup-app" */ "@digitalis/suite-base"
  );
  await initI18n();
  const { PanelGuideSite, loadSiteEntries, panelSlug, slugFromPath } = await loadPanelGuide();
  const entries = await loadSiteEntries();
  const slug = slugFromPath(window.location.pathname);
  if (slug != undefined && !entries.some((entry) => panelSlug(entry.info.title) === slug)) {
    // This panel's docs didn't load (e.g. a stale chunk after a deploy): keep the pre-rendered
    // page as it is rather than replacing it with the overview.
    return;
  }
  hydrateRoot(document.getElementById("root")!, <PanelGuideSite entries={entries} slug={slug} />);
}

void main();
