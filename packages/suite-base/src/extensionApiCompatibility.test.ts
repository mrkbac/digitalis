// SPDX-License-Identifier: MPL-2.0

// Guards extension compatibility: `@digitalis/suite` must stay identical to the upstream
// `@lichtblick/suite` release (no fork-only API), and what we hand extensions at runtime must
// implement the whole published `@lichtblick/suite` API and the whole stable `@foxglove/extension`
// API, so extensions built for either app keep working. To follow a new release, bump the
// `@lichtblick/suite-upstream` / `@foxglove/extension` devDependencies and fix what this reports.

import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import type * as Foxglove from "@foxglove/extension";
import type * as Lichtblick from "@lichtblick/suite-upstream";
import { expectTypeOf } from "vitest";

import type { PanelExtensionContext, RenderState } from "@digitalis/suite";
import type { ExtensionRenderState } from "@digitalis/suite-base/components/PanelExtensionAdapter/renderState";
import type { ExtensionPanelContext } from "@digitalis/suite-base/components/PanelExtensionAdapter/types";

const require = createRequire(import.meta.url);
const srcDir = (pkg: string) =>
  path.join(path.dirname(require.resolve(`${pkg}/package.json`)), "src");

/** Code lines without comments or indentation, so only the API shape is compared (as a line diff). */
const normalize = (source: string) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/.*$/gm, "")
    // We use the maintained @foxglove fork of the same package; the types are identical.
    .replaceAll("@lichtblick/message-definition", "@foxglove/message-definition")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

const ours = srcDir("@digitalis/suite");
const upstream = srcDir("@lichtblick/suite-upstream");
const sourceFiles = (dir: string) =>
  readdirSync(dir)
    .filter((f) => !f.includes(".test."))
    .sort();

describe("extension API compatibility", () => {
  it("@digitalis/suite has the same files as the upstream release", () => {
    expect(sourceFiles(ours)).toEqual(sourceFiles(upstream));
  });

  // Fails on any added, removed or changed API. Internal-only fields belong in suite-base types.
  it.each(sourceFiles(upstream))("@digitalis/suite %s matches the upstream release", (file) => {
    expect(normalize(readFileSync(path.join(ours, file), "utf8"))).toEqual(
      normalize(readFileSync(path.join(upstream, file), "utf8")),
    );
  });

  it("hands extensions objects that implement our, Lichtblick's and Foxglove's API", () => {
    // Type-only. The runtime objects are typed with these intersections, so tsc already fails when
    // our implementation misses or narrows any member; this pins that they stay that way.
    expectTypeOf<ExtensionPanelContext>().toExtend<PanelExtensionContext>();
    expectTypeOf<ExtensionPanelContext>().toExtend<Lichtblick.PanelExtensionContext>();
    expectTypeOf<ExtensionPanelContext>().toExtend<Foxglove.PanelExtensionContext>();
    expectTypeOf<ExtensionRenderState>().toExtend<RenderState>();
    expectTypeOf<ExtensionRenderState>().toExtend<Lichtblick.RenderState>();
    expectTypeOf<ExtensionRenderState>().toExtend<Foxglove.RenderState>();
  });
});
