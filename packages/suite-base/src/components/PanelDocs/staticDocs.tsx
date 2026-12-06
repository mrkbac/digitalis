// SPDX-License-Identifier: MPL-2.0

import { renderToStaticMarkup } from "react-dom/server";

import type { PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";

import type { PanelDocs, Row, Section } from "./PanelDocs";

/** One panel's guide page, as the in-app guide shows it (sections from `docSections`). */
export type StaticPanel = {
  info: PanelInfo;
  docs: PanelDocs;
  schemas: string[];
  sections: Section[];
};

export type StaticSite = {
  /** Shown in titles and the header, e.g. "Digitalis". */
  productName: string;
  /** The app's public URL, e.g. "https://digitalis.marko.im/", named in llms.txt. */
  appUrl: string;
  panels: StaticPanel[];
};

/** A page name from the panel's title: `Raw Messages` → `raw-messages`, `3D` → `3d`. */
export function panelSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const escape = (text: string): string =>
  text.replace(/[&<>"]/g, (char) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[char]};`);

/** `**label**` → bold, `` `path` `` → code, like the in-app guide. */
function inline(text: string): string {
  return text
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/)
    .map((part, index) =>
      index % 2 === 0
        ? escape(part)
        : part.startsWith("**")
          ? `<strong>${escape(part.slice(2, -2))}</strong>`
          : `<code>${escape(part.slice(1, -1))}</code>`,
    )
    .join("");
}

/** The button's icon as plain SVG, without MUI's injected styles. */
function iconSvg(row: Row): string {
  if (row.button == undefined) {
    return "";
  }
  const Icon = row.button.icon;
  return renderToStaticMarkup(<Icon />)
    .replace(/<style[^>]*>.*?<\/style>/g, "")
    .replace(/ class="[^"]*"/g, "");
}

function rowHtml(row: Row): string {
  if (row.steps != undefined) {
    const intro = row.intro != undefined ? `<p>${inline(row.intro)}</p>` : "";
    const steps = row.steps.map((step) => `<li>${inline(step)}</li>`).join("");
    return `<div class="task"><h3>${escape(row.term)}</h3>${intro}<ol>${steps}</ol></div>`;
  }
  const term =
    row.keys != undefined
      ? row.keys.map((key) => `<kbd>${escape(key)}</kbd>`).join(" ")
      : escape(row.term);
  return `<dt>${iconSvg(row)}${term}</dt><dd>${inline(row.text)}</dd>`;
}

function sectionHtml(section: Section): string {
  if (section.rows.some((row) => row.steps != undefined)) {
    return `<h2>${escape(section.title)}</h2>${section.rows.map(rowHtml).join("")}`;
  }
  // Settings rows come grouped by their node's path.
  let html = `<h2>${escape(section.title)}</h2><dl>`;
  let group: string | undefined;
  for (const row of section.rows) {
    if (row.group != undefined && row.group !== group) {
      html += `</dl><h3>${escape(row.group)}</h3><dl>`;
    }
    group = row.group;
    html += rowHtml(row);
  }
  return `${html}</dl>`;
}

const STYLE = `
:root { color-scheme: light dark; --bg: #fff; --fg: #1c1c22; --muted: #5e5e6a; --line: #e2e2e8;
  --accent: #d3562f; --code: #f2f2f5; }
@media (prefers-color-scheme: dark) { :root { --bg: #121217; --fg: #e8e8ee; --muted: #9a9aa6;
  --line: #2a2a33; --accent: #f5774d; --code: #1d1d24; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg);
  font: 15px/1.55 Inter, system-ui, -apple-system, "Segoe UI", sans-serif; }
a { color: var(--accent); text-decoration: none; } a:hover { text-decoration: underline; }
header { display: flex; gap: 16px; align-items: center; padding: 12px 24px;
  border-bottom: 1px solid var(--line); }
header .brand { font-weight: 700; color: var(--fg); }
.layout { display: flex; max-width: 1100px; margin: 0 auto; }
nav { width: 220px; flex-shrink: 0; padding: 24px 16px; border-right: 1px solid var(--line); }
nav a { display: block; padding: 3px 8px; border-radius: 4px; color: var(--fg); }
nav a[aria-current] { background: var(--code); color: var(--accent); }
main { flex: 1; min-width: 0; padding: 24px 32px 64px; }
h1 { margin: 0 0 4px; } h2 { margin: 32px 0 8px; font-size: 13px; letter-spacing: .08em;
  text-transform: uppercase; color: var(--muted); } h3 { margin: 16px 0 4px; font-size: 15px; }
.intro { font-size: 17px; margin: 0 0 12px; }
.live { display: inline-block; padding: 6px 12px; border: 1px solid var(--accent); border-radius: 4px; }
.task p { margin: 0; color: var(--muted); } .task ol { margin: 4px 0 0; padding-left: 22px; }
dl { display: grid; grid-template-columns: 210px 1fr; gap: 4px 16px; margin: 0; }
dt { font-weight: 600; display: flex; gap: 6px; align-items: center; } dd { margin: 0; color: var(--muted); }
dt svg { width: 18px; height: 18px; fill: currentColor; }
code, kbd, .schemas span { font: 13px "IBM Plex Mono", ui-monospace, monospace; background: var(--code);
  padding: 1px 5px; border-radius: 4px; }
kbd { border: 1px solid var(--line); }
.schemas { display: flex; flex-wrap: wrap; gap: 6px; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; }
.cards a { display: block; padding: 12px 14px; border: 1px solid var(--line); border-radius: 6px; color: var(--fg); }
.cards a span { display: block; color: var(--muted); font-size: 14px; }
@media (max-width: 720px) { nav { display: none; } main { padding: 16px; } dl { grid-template-columns: 1fr; } }
`;

function page(site: StaticSite, title: string, current: string | undefined, body: string): string {
  const nav = site.panels
    .map(({ info }) => {
      const slug = panelSlug(info.title);
      const attr = slug === current ? ' aria-current="page"' : "";
      return `<a href="./${slug}.html"${attr}>${escape(info.title)}</a>`;
    })
    .join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title><style>${STYLE}</style></head>
<body><header><a class="brand" href="../">${escape(site.productName)}</a>
<a href="./index.html">Panel guide</a></header>
<div class="layout"><nav aria-label="Panels">${nav}</nav><main>${body}</main></div></body></html>
`;
}

export function panelPage(site: StaticSite, panel: StaticPanel): string {
  const { info, docs, schemas, sections } = panel;
  // Relative, so each deploy (previews too) links to its own app
  const live = `../?${new URLSearchParams({ guide: info.type }).toString()}`;
  const schemaHtml =
    schemas.length > 0
      ? `<h2>Supported schemas</h2><div class="schemas">${schemas
          .map((schema) => `<span>${escape(schema)}</span>`)
          .join("")}</div>`
      : "";
  const body =
    `<h1>${escape(info.title)}</h1><p class="intro">${inline(docs.intro)}</p>` +
    `<a class="live" href="${escape(live)}">${
      docs.demo != undefined ? "Try it live, with a demo of each task" : "Open in the app"
    }</a>` +
    sections.map(sectionHtml).join("") +
    schemaHtml;
  return page(site, `${info.title} · ${site.productName} panel guide`, panelSlug(info.title), body);
}

export function indexPage(site: StaticSite): string {
  const cards = site.panels
    .map(
      ({ info, docs }) =>
        `<a href="./${panelSlug(info.title)}.html">${escape(info.title)}<span>${inline(docs.intro)}</span></a>`,
    )
    .join("");
  const body = `<h1>Panel guide</h1><p class="intro">What each ${escape(site.productName)} panel does and how to use it.</p><div class="cards">${cards}</div>`;
  return page(site, `${site.productName} panel guide`, undefined, body);
}

/** Every page as Markdown in one file, for LLMs (llms.txt convention). */
export function llmsText(site: StaticSite): string {
  const lines = [
    `# ${site.productName} panel guide`,
    "",
    `> What each panel of ${site.productName} (${site.appUrl}) does, how to use it, its settings and the schemas it reads.`,
  ];
  for (const { info, docs, schemas, sections } of site.panels) {
    lines.push("", `## ${info.title}`, "", docs.intro);
    for (const section of sections) {
      lines.push("", `### ${section.title}`);
      for (const row of section.rows) {
        const group = row.group != undefined ? `${row.group} › ` : "";
        lines.push(`- ${group}${row.term}: ${row.text}`);
      }
    }
    if (schemas.length > 0) {
      lines.push("", `Schemas: ${schemas.join(", ")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}
