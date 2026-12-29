// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { ReactNode, Suspense, useMemo } from "react";

import { useGuaranteedContext } from "@digitalis/hooks";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import ErrorBoundary from "@digitalis/suite-base/components/ErrorBoundary";
import { lazyPanel } from "@digitalis/suite-base/components/PanelLayout";
import { PanelWindowWorkspace } from "@digitalis/suite-base/components/PanelWindowWorkspace";
import CurrentLayoutContext from "@digitalis/suite-base/context/CurrentLayoutContext";
import { PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";
import useAddPanel from "@digitalis/suite-base/hooks/useAddPanel";
import { CircularProgress } from "@digitalis/suite-base/ui";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";

import { OneOffPanelContext, oneOffLayout, oneOffPanelId, useOneOffPanels } from "./oneOffPanels";

/** A panel outside the layout, with a config of its own under `configKey`. */
export function OneOffPanel({
  info,
  configKey = info.type,
  width,
  isPeek = false,
  onClose,
}: {
  info: PanelInfo;
  configKey?: string;
  /** What it starts at, to size its settings sidebar */
  width: number;
  /** A small card for a topic, titled with it. In the layout, the panel gets its usual title. */
  isPeek?: boolean;
  onClose: () => void;
}): ReactNode {
  const { type } = info;
  const layout = useGuaranteedContext(CurrentLayoutContext);
  const overlay = useMemo(
    () => oneOffLayout(layout, configKey, onClose),
    [configKey, layout, onClose],
  );
  const addPanel = useAddPanel();
  const actions = useMemo(
    () => ({
      pin: () => {
        const config = useOneOffPanels.getState().configs[configKey];
        addPanel({
          type,
          config: isPeek && config ? _.omit(config, PANEL_TITLE_CONFIG_KEY) : config,
        });
        onClose();
      },
      close: onClose,
      isPeek,
    }),
    [addPanel, configKey, onClose, type, isPeek],
  );
  const PanelComponent = lazyPanel(info.module);
  const panelId = oneOffPanelId(configKey);
  return (
    <OneOffPanelContext.Provider value={actions}>
      <CurrentLayoutContext.Provider value={overlay}>
        <PanelWindowWorkspace width={width} rootId={panelId}>
          <ErrorBoundary>
            <Suspense
              fallback={
                <EmptyState>
                  <CircularProgress size={28} />
                </EmptyState>
              }
            >
              <PanelComponent childId={panelId} />
            </Suspense>
          </ErrorBoundary>
        </PanelWindowWorkspace>
      </CurrentLayoutContext.Provider>
    </OneOffPanelContext.Provider>
  );
}
