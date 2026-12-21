// SPDX-License-Identifier: MPL-2.0

import { readFile } from "node:fs/promises";

import { changelogBody } from "./changelogBody";

describe("changelogBody", () => {
  it("drops the top-level title and keeps the intro and dated sections", () => {
    const markdown = "# Changelog\n\nHighlights.\n\n## 2026-12-19\n\n- A change.\n";

    expect(changelogBody(markdown)).toBe("Highlights.\n\n## 2026-12-19\n\n- A change.\n");
  });

  it("keeps a changelog that starts with a dated section", () => {
    const markdown = "## 2026-12-19\n\n- A change.\n";

    expect(changelogBody(markdown)).toBe(markdown);
  });
});

describe("changelogBody on the bundled CHANGELOG.md", () => {
  it("starts with the intro and keeps every dated section", async () => {
    const markdown = await readFile(
      new URL("../../../../../CHANGELOG.md", import.meta.url),
      "utf8",
    );
    const sections = markdown.match(/^## \d{4}-\d{2}-\d{2}$/gm) ?? [];

    const body = changelogBody(markdown);

    expect(body.startsWith("#")).toBe(false);
    expect(sections.length).toBeGreaterThan(0);
    expect(body.match(/^## \d{4}-\d{2}-\d{2}$/gm)).toEqual(sections);
  });
});
