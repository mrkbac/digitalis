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

const FONT_CSS = ["inter.css", "plex-mono.css"].map(
  (name) => new URL(`../../styles/assets/${name}`, import.meta.url),
);
/** Fonts the first paint needs; the others load when used. */
const PRELOAD_FONTS = ["Inter-Regular", "Inter-SemiBold", "PlexMono"];

/**
 * The app's @font-face rules, pointing at the web build's font files, plus preloads: without
 * them the page paints in a fallback font until its script runs, then reflows. The script later
 * injects the same rules with the same URLs, so nothing loads twice.
 */
function fontFaces(out: string): string {
  const built = fs.readdirSync(out).filter((file) => file.endsWith(".woff2"));
  const url = (name: string) => {
    const file = built.find((candidate) => candidate.startsWith(`${name}.`));
    if (file == undefined) {
      throw new Error(`No built font for ${name} in ${out}`);
    }
    return `../${file}`;
  };
  const css = FONT_CSS.map((file) => fs.readFileSync(file, "utf8"))
    .join("\n")
    .replace(
      /url\("@digitalis\/suite-base\/styles\/assets\/([\w-]+)\.woff2"\)/g,
      (_, name: string) => `url("${url(name)}")`,
    );
  const preloads = PRELOAD_FONTS.map(
    (name) => `<link rel="preload" href="${url(name)}" as="font" type="font/woff2" crossorigin>`,
  ).join("");
  return `${preloads}<style>${css}</style>`;
}

const TEST_SHELL = "<title>%TITLE%</title>%DESCRIPTION%<!--STYLES--><main><!--APP--></main>";

// Keep the styles' text, not just their names, so each page can ship the CSS it used.
muiCache.compat = true;
tssCache.compat = true;

it("renders the static panel guide", async () => {
  await initI18n();
  const entries = await loadSiteEntries();
  const out = process.env.DOCS_OUT;
  const shell = out != undefined ? fs.readFileSync(`${out}/docs/_shell.html`, "utf8") : TEST_SHELL;
  const fonts = out != undefined ? fontFaces(out) : "";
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
    return fillShell(shell, {
      title: guidePageTitle(panelTitle),
      description,
      styles: fonts + styles,
      app,
    });
  };

  const files: Record<string, string> = {
    "docs/index.html": render(
      undefined,
      undefined,
      `How to use ${product}: message paths, functions and every panel.`,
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
  // Generated from the functions themselves (message-path's modifiers.ts)
  expect(files["docs/message-paths.html"]).toContain(".@derivative");
  expect(files["docs/connect-to-a-robot.html"]).toContain("Tailscale");
  expect(files["docs/plot.html"]).toContain("Plot one value against another");
  // The browser hydrates with the real product name; the tests' one would mismatch on every page.
  expect(files["docs/plot.html"]).not.toContain("TestApp");
  expect(files["docs/plot.html"]).toMatch(/<style data-emotion="mui [^"]+">\S/);
  // Renders every page, which takes longer than the default 5 s on a busy machine.
}, 60_000);
