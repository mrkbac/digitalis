// SPDX-License-Identifier: MPL-2.0

/**
 * Pre-renders the panel guide: `pnpm docs:build` renders the same React page the browser then
 * hydrates (PanelGuideSite) into the docs shell of the web build (DOCS_OUT), one page per panel,
 * plus `/llms.txt`. It runs under vitest, which resolves the panels' modules like the app does.
 * Without DOCS_OUT it only checks that every page renders.
 */

import fs from "node:fs";
import { renderToString } from "react-dom/server";

import { initI18n } from "@digitalis/suite-base/i18n";
import { muiCache } from "@digitalis/suite-base/theme/ThemeProvider";

import {
  PanelGuideSite,
  guidePageTitle,
  loadSiteEntries,
  panelSlug,
  tssCache,
} from "./PanelGuideSite";
import { fillShell, llmsText } from "./staticDocs";
import rootPackage from "../../../../../package.json";

const TEST_SHELL = "<title>%TITLE%</title>%DESCRIPTION%<!--STYLES--><main><!--APP--></main>";

// Keep the styles' text, not just their names, so each page can ship the CSS it used.
muiCache.compat = true;
tssCache.compat = true;

it("renders the static panel guide", async () => {
  await initI18n();
  const entries = await loadSiteEntries();
  const out = process.env.DOCS_OUT;
  const shell = out != undefined ? fs.readFileSync(`${out}/docs/_shell.html`, "utf8") : TEST_SHELL;
  const product = rootPackage.productName;

  const render = (
    slug: string | undefined,
    panelTitle: string | undefined,
    description: string,
  ) => {
    for (const cache of [muiCache, tssCache]) {
      cache.inserted = {};
    }
    const app = renderToString(<PanelGuideSite entries={entries} slug={slug} />);
    // In the form emotion picks up when the page hydrates, so nothing is inserted twice.
    const styles = [muiCache, tssCache]
      .map(
        (cache) =>
          `<style data-emotion="${cache.key} ${Object.keys(cache.inserted).join(" ")}">${Object.values(
            cache.inserted,
          )
            .filter((css) => typeof css === "string")
            .join("")}</style>`,
      )
      .join("");
    return fillShell(shell, { title: guidePageTitle(panelTitle), description, styles, app });
  };

  const files: Record<string, string> = {
    "docs/index.html": render(
      undefined,
      undefined,
      `What each ${product} panel does and how to use it.`,
    ),
    "llms.txt": llmsText(entries, product, rootPackage.homepage),
  };
  for (const { info, docs } of entries) {
    if (info.hidden !== true) {
      files[`docs/${panelSlug(info.title)}.html`] = render(
        panelSlug(info.title),
        info.title,
        docs.intro,
      );
    }
  }

  if (out != undefined) {
    for (const [file, content] of Object.entries(files)) {
      fs.writeFileSync(`${out}/${file}`, content);
    }
    // Only a template for the pages above; don't deploy it.
    fs.rmSync(`${out}/docs/_shell.html`);
  }
  expect(files["docs/plot.html"]).toContain("Plot one value against another");
  // The browser hydrates with the real product name; the tests' one would mismatch on every page.
  expect(files["docs/plot.html"]).not.toContain("TestApp");
  expect(files["docs/plot.html"]).toMatch(/<style data-emotion="mui [^"]+">\S/);
});
