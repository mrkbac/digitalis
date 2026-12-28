// SPDX-License-Identifier: MPL-2.0

import { fillShell, sitemap } from "./staticDocs";

it("fills the shell with escaped metadata, keeping `$` sequences as written", () => {
  const page = {
    title: "A & B",
    description: "Costs $$ and $&",
    path: "docs/plot",
    styles: "<style>$'</style>",
    app: "$`",
  };
  expect(
    fillShell("<title>%TITLE%</title>%TITLE%|%PATH%|%DESCRIPTION%</head><!--APP-->", page),
  ).toBe(
    "<title>A &amp; B</title>A &amp; B|docs/plot|Costs $$ and $&amp;<style>$'</style></head>$`",
  );
});

it("lists the pages with their full address", () => {
  expect(sitemap("https://example.com/", ["", "docs/plot"])).toBe(
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/docs/plot</loc></url>
</urlset>
`,
  );
});
