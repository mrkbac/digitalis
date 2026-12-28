// SPDX-License-Identifier: MPL-2.0

import { createHash } from "node:crypto";
import path from "node:path";

/**
 * The class name a CSS Module's `local` class gets, e.g. `Panel_root_3f2a1`. Shared by the app's
 * build and by the one that pre-renders the panel guide, which must agree for the page to hydrate.
 */
export function cssModuleName(file: string, local: string): string {
  const id = path
    .relative(import.meta.dirname, file)
    .split(path.sep)
    .join("/");
  const hash = createHash("sha256").update(id).digest("hex").slice(0, 5);
  return `${path.basename(file).replace(/\.module\.css$/, "")}_${local}_${hash}`;
}
