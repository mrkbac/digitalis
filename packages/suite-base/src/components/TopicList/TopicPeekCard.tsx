// SPDX-License-Identifier: MPL-2.0

import { Suspense, useEffect, useMemo, useState } from "react";

import { useGuaranteedContext } from "@digitalis/hooks";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import ErrorBoundary from "@digitalis/suite-base/components/ErrorBoundary";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import {
  OneOffPanelContext,
  oneOffLayout,
  oneOffPanelId,
  useOneOffPanels,
} from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import { lazyPanel } from "@digitalis/suite-base/components/PanelLayout";
import { PanelWindowWorkspace } from "@digitalis/suite-base/components/PanelWindowWorkspace";
import CurrentLayoutContext from "@digitalis/suite-base/context/CurrentLayoutContext";
import { PanelInfo, usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import useAddPanel from "@digitalis/suite-base/hooks/useAddPanel";
import { queuePanelDrop } from "@digitalis/suite-base/services/messagePathDragging/panelDropRegistry";
import { CircularProgress, Paper, Popper } from "@digitalis/suite-base/ui";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";

import classes from "./TopicPeekCard.module.css";
import {
  getDefaultPanelType,
  getOpenInPanels,
  loadOpenInSchemas,
} from "./useOpenMessagePathsInPanel";

const WIDTH = 480;

/** A topic beside its row, in the panel that a double-click opens it in. */
export function TopicPeekCard({
  topicName,
  anchorEl,
  isTouch,
  onClose,
}: {
  topicName: string;
  anchorEl: HTMLElement;
  isTouch: boolean;
  onClose: () => void;
}): React.JSX.Element | undefined {
  const panelCatalog = usePanelCatalog();
  const schemaName = useMessagePipeline(
    (ctx) => ctx.sortedTopics.find(({ name }) => name === topicName)?.schemaName,
  );
  const [info, setInfo] = useState<PanelInfo>();

  useEffect(() => {
    let isClosed = false;
    const panels = panelCatalog.getPanels();
    const path = {
      path: topicName,
      topicName,
      rootSchemaName: schemaName,
      isTopic: true,
      isLeaf: false,
    };
    void loadOpenInSchemas(panels).then((schemas) => {
      if (isClosed) {
        return;
      }
      const type = getDefaultPanelType(getOpenInPanels(panels, schemas, [path]));
      const next = panelCatalog.getPanelByType(type);
      const config =
        type === "RawMessages"
          ? { topicPath: topicName, expansion: "all" }
          : { [PANEL_TITLE_CONFIG_KEY]: topicName, ...next?.openIn?.config?.([topicName]) };
      useOneOffPanels.setState(({ configs }) => ({ configs: { ...configs, [type]: config } }));
      if (type !== "RawMessages" && !next?.openIn?.config) {
        queuePanelDrop(oneOffPanelId(type), [path]);
      }
      setInfo(next);
    });
    return () => {
      isClosed = true;
    };
  }, [panelCatalog, schemaName, topicName]);

  return (
    <Popper
      open
      anchorEl={anchorEl}
      onClose={onClose}
      placement={isTouch ? "bottom-start" : "right-start"}
    >
      <Paper elevation={8} className={classes.card} data-testid="topic-peek">
        {info && <PeekedPanel info={info} onClose={onClose} />}
      </Paper>
    </Popper>
  );
}

function PeekedPanel({
  info,
  onClose,
}: {
  info: PanelInfo;
  onClose: () => void;
}): React.JSX.Element {
  const { type } = info;
  const layout = useGuaranteedContext(CurrentLayoutContext);
  const overlay = useMemo(() => oneOffLayout(layout, type, onClose), [layout, onClose, type]);
  const addPanel = useAddPanel();
  const actions = useMemo(
    () => ({
      pin: () => {
        addPanel({ type, config: useOneOffPanels.getState().configs[type] });
        onClose();
      },
      close: onClose,
    }),
    [addPanel, onClose, type],
  );
  const PanelComponent = lazyPanel(info.module);
  const panelId = oneOffPanelId(type);
  return (
    <OneOffPanelContext.Provider value={actions}>
      <CurrentLayoutContext.Provider value={overlay}>
        <PanelWindowWorkspace width={WIDTH} rootId={panelId}>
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
