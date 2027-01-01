// SPDX-License-Identifier: MPL-2.0

/**
 * Pre-renders the panel guide: `pnpm docs:build` renders the same React page the browser then
 * hydrates (PanelGuideSite) into the docs shell of the web build (DOCS_OUT), one page per panel,
 * plus `/llms.txt`. It runs under vitest, which resolves the panels' modules like the app does.
 * Without DOCS_OUT it only checks that every page renders.
 */

/// <reference types="vite/types/importMeta.d.ts" />

import fs from "node:fs";
import { renderToString } from "react-dom/server";

import { initI18n } from "@digitalis/suite-base/i18n";
import { basename } from "@digitalis/suite-base/util/path";

import rootPackage from "../../../../../package.json";
import { panelSlug } from "./PanelDocs";
import { PanelGuideSite, guidePageTitle, loadSiteEntries } from "./PanelGuideSite";
import { fillShell, llmsText, sitemap } from "./staticDocs";

const FONT_CSS = ["digitalis-sans.css", "plex-mono.css"].map(
  (name) => new URL(`../../styles/assets/${name}`, import.meta.url),
);
/** Fonts the first paint needs; the others load when used. */
const PRELOAD_FONTS = ["DigitalisSans", "PlexMono"];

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

const TEST_SHELL = "<head><title>%TITLE%</title>%DESCRIPTION%</head><main><!--APP--></main>";

/** The variables and the page itself, which every page needs. */
const PAGE_CSS: Record<string, string> = import.meta.glob(
  ["../../../../theme/src/theme.css", "../../styles/page.css"],
  { query: "?inline", import: "default", eager: true },
);
/** The components' styles, with the class names of the app's build (`cssModuleName`). */
const COMPONENT_CSS: Record<string, string> = import.meta.glob(
  ["../../../../theme/src/SvgIcon.css", "../../{ui,components,panels}/**/*.css"],
  { query: "?inline", import: "default", eager: true },
);

/** The styles `html` uses: without them the page is unstyled until its script runs. */
function usedStyles(html: string): string {
  const used = new Set(
    [...html.matchAll(/ class="([^"]+)"/g)].flatMap(([, names]) => names!.split(/\s+/)),
  );
  // A CSS module applies through its own classes (`cssModuleName`). It may also name shared ones,
  // like `.ui-Button`, only to adjust them inside its component.
  const components = Object.entries(COMPONENT_CSS).flatMap(([file, css]) => {
    const own = file.endsWith(".module.css") ? `${basename(file, ".module.css")}_` : "";
    const names = [...css.matchAll(/\.([A-Za-z][\w-]*)/g)].map(([, name]) => name!);
    return names.some((name) => name.startsWith(own) && used.has(name)) ? [css] : [];
  });
  const css = [...Object.values(PAGE_CSS), ...components].join("\n");
  return `<style>${css.replace(/\/\*.*?\*\//gs, "").replace(/\s+/g, " ")}</style>`;
}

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
    const app = renderToString(<PanelGuideSite entries={entries} slug={slug} />);
    return fillShell(shell, {
      title: guidePageTitle(panelTitle),
      description,
      path: `docs/${slug ?? ""}`,
      styles: fonts + usedStyles(app),
      app,
    });
  };

  // Cloudflare Pages serves `plot.html` as `plot`.
  const slugs = entries.map(({ info }) => panelSlug(info.title));
  const files: Record<string, string> = {
    "docs/index.html": render(
      undefined,
      undefined,
      `How to use ${product}: message paths, functions and every panel.`,
    ),
    "llms.txt": llmsText(entries, product, rootPackage.homepage),
    "sitemap.xml": sitemap(rootPackage.homepage, [
      "",
      "docs/",
      ...slugs.map((slug) => `docs/${slug}`),
    ]),
    "robots.txt": `User-agent: *\nAllow: /\n\nSitemap: ${rootPackage.homepage}sitemap.xml\n`,
  };
  for (const { info, docs } of entries) {
    files[`docs/${panelSlug(info.title)}.html`] = render(
      panelSlug(info.title),
      info.title,
      docs.intro,
    );
  }

  if (out != undefined) {
    for (const [file, content] of Object.entries(files)) {
      fs.writeFileSync(`${out}/${file}`, content);
    }
    // Only a template for the pages above; don't deploy it.
    fs.rmSync(`${out}/docs/_shell.html`);
  }
  expect(files["sitemap.xml"]).toContain(`<loc>${rootPackage.homepage}docs/plot</loc>`);
  // Generated from the functions themselves (message-path's modifiers.ts)
  expect(files["docs/message-paths.html"]).toContain(".derivative()");
  expect(files["docs/connect-to-a-robot.html"]).toContain("Tailscale");
  expect(files["docs/plot.html"]).toContain("Plot one value against another");
  // The browser hydrates with the real product name; the tests' one would mismatch on every page.
  expect(files["docs/plot.html"]).not.toContain("TestApp");
  // Nor would a wrapper that ThemeProvider draws only inside of another one
  expect(files["docs/plot.html"]).not.toContain('style="display:contents"');
  expect(files["docs/plot.html"]).toMatch(/<style>[^<]*\.PanelGuideSite_page_\w+/);
  // Shared styles are there, but not those of components that the page doesn't have
  expect(files["docs/plot.html"]).toContain(".ui-ButtonBase");
  expect(files["docs/plot.html"]).not.toContain(".ChatHistory_");
  // Renders every page, which takes longer than the default 5 s on a busy machine.
}, 60_000);
