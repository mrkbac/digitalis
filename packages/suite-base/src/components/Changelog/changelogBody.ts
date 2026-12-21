// SPDX-License-Identifier: MPL-2.0

/** The changelog without its top-level title, which the surrounding tab already names. */
export function changelogBody(markdown: string): string {
  return markdown.replace(/^\s*# [^\n]*\n+/, "");
}
