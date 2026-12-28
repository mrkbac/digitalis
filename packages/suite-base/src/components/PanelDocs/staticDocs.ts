// SPDX-License-Identifier: MPL-2.0

import type { LoadedDocs } from "./PanelDocs";

/** Every page as Markdown in one file, for LLMs (llms.txt convention). */
export function llmsText(
  entries: readonly LoadedDocs[],
  productName: string,
  appUrl: string,
): string {
  const lines = [
    `# ${productName} guide`,
    "",
    `> How to use ${productName} (${appUrl}): message paths and their functions, and what each panel does, its settings and the schemas it reads.`,
  ];
  for (const { info, docs, schemas, sections } of entries) {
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

/** The pages search engines should know, by path under `homepage` (sitemaps.org). */
export function sitemap(homepage: string, paths: readonly string[]): string {
  const urls = paths.map((path) => `  <url><loc>${homepage}${path}</loc></url>\n`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}</urlset>\n`;
}

/**
 * Fills the docs page shell the web build writes (`docs/_shell.html`, with the scripts that
 * hydrate the page) with one pre-rendered page.
 */
export function fillShell(
  shell: string,
  page: { title: string; description: string; path: string; styles: string; app: string },
): string {
  const escape = (text: string) =>
    text.replace(
      /[&<>"]/g,
      (char) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[char]};`,
    );
  return (
    shell
      // Callbacks: a replacement string would expand `$&` and the like.
      .replaceAll("%TITLE%", () => escape(page.title))
      .replaceAll("%DESCRIPTION%", () => escape(page.description))
      .replaceAll("%PATH%", () => escape(page.path))
      // After the build's style sheet, as in the app
      .replace("</head>", () => `${page.styles}</head>`)
      .replace("<!--APP-->", () => page.app)
  );
}
