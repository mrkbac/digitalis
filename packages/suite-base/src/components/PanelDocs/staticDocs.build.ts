// SPDX-License-Identifier: MPL-2.0

/**
 * Pre-renders the panel guide to static pages: `pnpm docs:build` writes them into DOCS_OUT (the
 * web build's output), so they deploy with the app. It runs under vitest, which resolves the
 * panels' docs modules like the app does. Without DOCS_OUT it only checks that every page renders.
 */

import fs from "node:fs";

import { initI18n, sharedI18nObject } from "@digitalis/suite-base/i18n";
import { getBuiltin } from "@digitalis/suite-base/panels";

import { docSections } from "./PanelDocs";
import { indexPage, llmsText, panelPage, panelSlug, type StaticPanel } from "./staticDocs";
import rootPackage from "../../../../../package.json";

it("renders the static panel guide", async () => {
  await initI18n();
  const panels: StaticPanel[] = [];
  for (const info of getBuiltin(sharedI18nObject.getFixedT(null, "panels"))) {
    if (info.docs == undefined || info.hidden === true) {
      continue;
    }
    const docs = (await info.docs()).default;
    const { schemas, sections } = docSections(info, docs, {
      t: sharedI18nObject.getFixedT(null, "panelToolbar"),
      tButtons: sharedI18nObject.getFixedT(null, "panelButtons"),
      tShortcuts: sharedI18nObject.getFixedT(null, "keyboardShortcuts"),
    });
    panels.push({ info, docs, schemas, sections });
  }
  panels.sort((a, b) => a.info.title.localeCompare(b.info.title));

  const site = { productName: rootPackage.productName, appUrl: rootPackage.homepage, panels };
  const files: Record<string, string> = {
    "docs/index.html": indexPage(site),
    "llms.txt": llmsText(site),
  };
  for (const panel of panels) {
    files[`docs/${panelSlug(panel.info.title)}.html`] = panelPage(site, panel);
  }

  const out = process.env.DOCS_OUT;
  if (out != undefined) {
    for (const [file, content] of Object.entries(files)) {
      const target = `${out}/${file}`;
      fs.mkdirSync(target.slice(0, target.lastIndexOf("/")), { recursive: true });
      fs.writeFileSync(target, content);
    }
  }
  expect(files["docs/plot.html"]).toContain("<h2>How to</h2>");
});
