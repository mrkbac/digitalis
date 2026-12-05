// SPDX-License-Identifier: MPL-2.0

// Guards extension compatibility: what we hand extensions at runtime must implement the whole
// published `@lichtblick/suite` API and the whole stable `@foxglove/extension` API, so extensions
// built for either app keep working. `@digitalis/suite` (our own API) may grow beyond both. To
// follow a new release, bump the `@lichtblick/suite-upstream` / `@foxglove/extension`
// devDependencies and fix what tsc reports.

import type * as Foxglove from "@foxglove/extension";
import type * as Lichtblick from "@lichtblick/suite-upstream";
import { expectTypeOf } from "vitest";

import type { PanelExtensionContext, RenderState } from "@digitalis/suite";
import type { ExtensionRenderState } from "@digitalis/suite-base/components/PanelExtensionAdapter/renderState";
import type { ExtensionPanelContext } from "@digitalis/suite-base/components/PanelExtensionAdapter/types";

describe("extension API compatibility", () => {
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
