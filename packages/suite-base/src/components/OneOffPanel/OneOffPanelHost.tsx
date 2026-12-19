// SPDX-License-Identifier: MPL-2.0

import { CircularProgress } from "@mui/material";
// Not BackClosable's Popover: Back for quick panels is the host's own (useBackCloses).
import Popover from "@mui/material/Popover";
import { ReactNode, Suspense, useMemo } from "react";
import { makeStyles } from "tss-react/mui";

import { useGuaranteedContext } from "@digitalis/hooks";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import ErrorBoundary from "@digitalis/suite-base/components/ErrorBoundary";
import { lazyPanel } from "@digitalis/suite-base/components/PanelLayout";
import { PanelWindowWorkspace } from "@digitalis/suite-base/components/PanelWindowWorkspace";
import CurrentLayoutContext from "@digitalis/suite-base/context/CurrentLayoutContext";
import { PanelInfo, usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import useAddPanel from "@digitalis/suite-base/hooks/useAddPanel";
import {
  NARROW_FULL_SCREEN_PAPER,
  useBackCloses,
  useNarrowWindow,
} from "@digitalis/suite-base/hooks/useNarrowWindow";

import {
  OneOffPanelContext,
  closeOneOffPanel,
  oneOffLayout,
  oneOffPanelId,
  useOneOffPanels,
} from "./oneOffPanels";

const useStyles = makeStyles()({
  popover: {
    width: 640,
    height: "70vh",
    maxWidth: "calc(100vw - 32px)",
    display: "flex",
  },
  // A phone shows it as a page, not a popover a few pixels short of the edges
  fullScreen: {
    ...NARROW_FULL_SCREEN_PAPER,
    width: "100%",
    maxWidth: "none",
    // Popover writes its position inline
    top: "0 !important",
    left: "0 !important",
  },
  body: {
    flex: 1,
    minWidth: 0,
    // The panel (and its settings sidebar) fill all of it
    display: "grid",
    gridTemplate: "minmax(0, 1fr) / minmax(0, 1fr)",
  },
});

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
  const { classes, cx } = useStyles();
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
      onClose={(event: { target?: EventTarget | null; defaultPrevented?: boolean }, reason) => {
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
      }}
      anchorOrigin={{ vertical: up ? "top" : "bottom", horizontal: "center" }}
      transformOrigin={{ vertical: up ? "bottom" : "top", horizontal: "center" }}
      slotProps={{ paper: { className: cx(classes.popover, { [classes.fullScreen]: narrow }) } }}
    >
      {body}
    </Popover>
  );
}
