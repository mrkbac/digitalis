// SPDX-License-Identifier: MPL-2.0

import { ReactNode, Suspense, useMemo } from "react";

import { useGuaranteedContext } from "@digitalis/hooks";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import ErrorBoundary from "@digitalis/suite-base/components/ErrorBoundary";
import { lazyPanel } from "@digitalis/suite-base/components/PanelLayout";
import { PanelWindowWorkspace } from "@digitalis/suite-base/components/PanelWindowWorkspace";
import CurrentLayoutContext from "@digitalis/suite-base/context/CurrentLayoutContext";
import { PanelInfo, usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import useAddPanel from "@digitalis/suite-base/hooks/useAddPanel";
import { useBackCloses, useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
// Not those of BackClosable: Back for quick panels is the host's own (useBackCloses).
// eslint-disable-next-line no-restricted-imports
import { CircularProgress, type CloseReason, Dialog, Popover } from "@digitalis/suite-base/ui";

import classes from "./OneOffPanelHost.module.css";
import {
  OneOffPanelContext,
  closeOneOffPanel,
  oneOffLayout,
  oneOffPanelId,
  useOneOffPanels,
} from "./oneOffPanels";

const EDITABLE = "input,textarea,select,[contenteditable=true],.monaco-editor";

/** Shows the one-off panel opened from the app bar, if any. */
export function OneOffPanelHost(): ReactNode {
  const open = useOneOffPanels((state) => state.open);
  return open && <Opened key={open.type} type={open.type} anchorEl={open.anchorEl} />;
}

/** Split out so the workspace needs the panel catalog only while a one-off panel is open. */
function Opened({ type, anchorEl }: { type: string; anchorEl?: HTMLElement }): ReactNode {
  const info = usePanelCatalog().getPanelByType(type);
  return info?.oneOff === true && <Host info={info} anchorEl={anchorEl} />;
}

function Host({ info, anchorEl }: { info: PanelInfo; anchorEl?: HTMLElement }): ReactNode {
  const narrow = useNarrowWindow();
  // A phone shows it as a page: Back closes it, not the source under it
  useBackCloses({ open: true, onClose: closeOneOffPanel });
  const { type } = info;
  const layout = useGuaranteedContext(CurrentLayoutContext);
  const overlay = useMemo(() => oneOffLayout(layout, type, closeOneOffPanel), [layout, type]);
  const addPanel = useAddPanel();
  const actions = useMemo(
    () => ({
      pin: () => {
        addPanel({ type, config: useOneOffPanels.getState().configs[type] });
        closeOneOffPanel();
      },
      close: closeOneOffPanel,
    }),
    [addPanel, type],
  );
  const PanelComponent = lazyPanel(info.module);
  const panelId = oneOffPanelId(type);

  const body = (
    <div className={classes.body} role="dialog" aria-label={info.title}>
      <OneOffPanelContext.Provider value={actions}>
        <CurrentLayoutContext.Provider value={overlay}>
          <PanelWindowWorkspace width={640} rootId={panelId}>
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
    </div>
  );

  // Opens away from the edge its button is on: down from the app bar, up from the playback bar
  const anchored = anchorEl?.isConnected === true;
  const rect = anchored ? anchorEl.getBoundingClientRect() : undefined;
  const up = rect != undefined && rect.top + rect.height / 2 > window.innerHeight / 2;
  const onClose = (
    event: { target?: EventTarget | null; defaultPrevented?: boolean },
    reason: CloseReason,
  ) => {
    // Escape in a field or editor is the field's own (to clear it, or reset a draft), and so
    // is one a control inside already handled (it calls preventDefault)
    if (
      reason === "escapeKeyDown" &&
      (event.defaultPrevented === true ||
        (event.target instanceof Element && event.target.closest(EDITABLE) != undefined))
    ) {
      return;
    }
    closeOneOffPanel();
  };
  if (narrow) {
    return (
      <Dialog open fullScreen onClose={onClose} classes={{ paper: classes.fullScreen }}>
        {body}
      </Dialog>
    );
  }
  return (
    <Popover
      open
      // Without its button (gone, or opened from code), it drops down from the top center
      {...(anchored
        ? { anchorEl }
        : {
            anchorReference: "anchorPosition",
            anchorPosition: { top: 48, left: window.innerWidth / 2 },
          })}
      onClose={onClose}
      anchorOrigin={{ vertical: up ? "top" : "bottom", horizontal: "center" }}
      transformOrigin={{ vertical: up ? "bottom" : "top", horizontal: "center" }}
      slotProps={{ paper: { className: classes.popover } }}
    >
      {body}
    </Popover>
  );
}
