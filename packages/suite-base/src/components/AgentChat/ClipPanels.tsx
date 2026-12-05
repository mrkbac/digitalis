// SPDX-License-Identifier: MPL-2.0

import { ReactNode, Suspense } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";

import ErrorBoundary from "@lichtblick/suite-base/components/ErrorBoundary";
import { lazyPanel } from "@lichtblick/suite-base/components/PanelLayout";
import { LayoutData } from "@lichtblick/suite-base/context/CurrentLayoutContext/actions";
import { usePanelCatalog } from "@lichtblick/suite-base/context/PanelCatalogContext";
import MockCurrentLayoutProvider from "@lichtblick/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import { getPanelTypeFromId } from "@lichtblick/suite-base/util/layout";

/**
 * The panels a clip is recording that were made just for it, as a layout of their own: their
 * configs, and the user's global variables. Unset when no clip has any.
 */
export const useClipPanels = create<{ layout: Partial<LayoutData> | undefined }>(() => ({
  layout: undefined,
}));

/**
 * Draws the clip's own panels under the app, with a layout of their own so they never enter the
 * user's layout, its history or its saved copy. The clip moves them onto its stage to record.
 */
export function ClipPanels(): ReactNode {
  const layout = useClipPanels((state) => state.layout);
  return layout ? <ClipPanelsLayout layout={layout} /> : undefined;
}

/** Split out so the workspace needs the panel catalog only while a clip has its own panels. */
function ClipPanelsLayout({ layout }: { layout: Partial<LayoutData> }): ReactNode {
  const panelCatalog = usePanelCatalog();
  const ids = Object.keys(layout.configById ?? {});
  return createPortal(
    // A clip's panels start from their configs: a new clip gets a new layout.
    <MockCurrentLayoutProvider key={ids.join()} initialState={layout}>
      {/* Not fixed: a fixed element is a stacking context of its own, which would keep the
          panels under the clip's stage when it lifts them. */}
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: 640,
          height: 360,
          zIndex: -1,
          display: "flex",
          flexDirection: "column",
          pointerEvents: "none",
        }}
      >
        {ids.map((id) => {
          const info = panelCatalog.getPanelByType(getPanelTypeFromId(id));
          const PanelComponent = info && lazyPanel(info.module);
          return (
            <div key={id} style={{ flex: 1, minHeight: 0, display: "flex" }}>
              <ErrorBoundary>
                <Suspense fallback={undefined}>
                  {PanelComponent && <PanelComponent childId={id} />}
                </Suspense>
              </ErrorBoundary>
            </div>
          );
        })}
      </div>
    </MockCurrentLayoutProvider>,
    document.body,
  );
}
