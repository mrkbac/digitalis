// SPDX-License-Identifier: MPL-2.0

import { CircularProgress, Paper, Popover } from "@mui/material";
import { ReactNode, Suspense, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { useGuaranteedContext } from "@digitalis/hooks";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import ErrorBoundary from "@digitalis/suite-base/components/ErrorBoundary";
import { lazyPanel } from "@digitalis/suite-base/components/PanelLayout";
import { PanelWindowWorkspace } from "@digitalis/suite-base/components/PanelWindowWorkspace";
import { ResizeHandle } from "@digitalis/suite-base/components/Sidebars";
import CurrentLayoutContext from "@digitalis/suite-base/context/CurrentLayoutContext";
import { PanelInfo, usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import useAddPanel from "@digitalis/suite-base/hooks/useAddPanel";

import {
  OneOffPanelContext,
  closeOneOffPanel,
  oneOffLayout,
  oneOffPanelId,
  useOneOffPanels,
} from "./oneOffPanels";

const MIN_DRAWER_WIDTH = 360;
const KEYBOARD_STEP = 32;

const useStyles = makeStyles()((theme) => ({
  popover: {
    width: 640,
    height: "70vh",
    maxWidth: "calc(100vw - 32px)",
    display: "flex",
  },
  // Over the right edge of the layout area, which the host is rendered in
  drawer: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    maxWidth: "100%",
    zIndex: theme.zIndex.drawer,
    display: "flex",
    borderLeft: `1px solid ${theme.palette.divider}`,
  },
  body: {
    flex: 1,
    minWidth: 0,
    // The panel (and its settings sidebar) fill all of it
    display: "grid",
    gridTemplate: "minmax(0, 1fr) / minmax(0, 1fr)",
  },
}));

/** Shows the one-off panel opened from the app bar, if any. */
export function OneOffPanelHost(): ReactNode {
  const open = useOneOffPanels((state) => state.open);
  return open && <Opened key={open.type} type={open.type} anchorEl={open.anchorEl} />;
}

/** Split out so the workspace needs the panel catalog only while a one-off panel is open. */
function Opened({ type, anchorEl }: { type: string; anchorEl?: HTMLElement }): ReactNode {
  const info = usePanelCatalog().getPanelByType(type);
  return info?.oneOff != undefined && <Host info={info} anchorEl={anchorEl} />;
}

function Host({ info, anchorEl }: { info: PanelInfo; anchorEl?: HTMLElement }): ReactNode {
  const { classes } = useStyles();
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
          <PanelWindowWorkspace
            width={info.oneOff === "drawer" ? useOneOffPanels.getState().drawerWidth : 640}
            rootId={panelId}
          >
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

  if (info.oneOff === "popover" && anchorEl?.isConnected === true) {
    // Opens away from the edge its button is on: down from the app bar, up from the playback bar
    const rect = anchorEl.getBoundingClientRect();
    const up = rect.top + rect.height / 2 > window.innerHeight / 2;
    return (
      <Popover
        open
        anchorEl={anchorEl}
        onClose={closeOneOffPanel}
        anchorOrigin={{ vertical: up ? "top" : "bottom", horizontal: "center" }}
        transformOrigin={{ vertical: up ? "bottom" : "top", horizontal: "center" }}
        slotProps={{ paper: { className: classes.popover } }}
      >
        {body}
      </Popover>
    );
  }
  return <Drawer returnFocusTo={anchorEl}>{body}</Drawer>;
}

/** Docked to the right and not modal, so the layout stays usable next to it (e.g. while editing scripts). */
function Drawer({
  children,
  returnFocusTo,
}: {
  children: ReactNode;
  returnFocusTo?: HTMLElement;
}): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("panelToolbar");
  const width = useOneOffPanels((state) => state.drawerWidth);
  const paperRef = useRef<HTMLDivElement>(null);
  // Focus moves into the drawer, and back to the button that opened it when it closes.
  useEffect(() => {
    paperRef.current?.focus();
    return () => {
      returnFocusTo?.focus();
    };
  }, [returnFocusTo]);
  const resize = (next: number) => {
    // No wider than the layout area (once it has been laid out)
    const area = paperRef.current?.parentElement?.clientWidth ?? 0;
    const max = area > 0 ? area : Infinity;
    useOneOffPanels.setState({
      drawerWidth: Math.round(Math.min(Math.max(next, MIN_DRAWER_WIDTH), max)),
    });
  };
  return (
    <Paper
      square
      elevation={8}
      className={classes.drawer}
      style={{ width }}
      ref={paperRef}
      tabIndex={-1}
      onKeyDown={(event) => {
        // Escape belongs to the editor or field that has focus (e.g. to close its suggestions).
        const el = event.target as HTMLElement;
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          el.closest("input,textarea,[contenteditable=true],.monaco-editor") == undefined
        ) {
          closeOneOffPanel();
        }
      }}
    >
      {/* The sidebars' handle; it reports where the pointer is across the drawer, which is
          anchored on the right: its new width is the part to the right of the pointer. */}
      <ResizeHandle
        onResize={(percentage) => {
          resize(((paperRef.current?.offsetWidth ?? width) * (100 - percentage)) / 100);
        }}
        onResizeEnd={() => {}}
        aria-label={t("resizeDrawer")}
        aria-valuenow={width}
        aria-valuemin={MIN_DRAWER_WIDTH}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            resize(width + (event.key === "ArrowLeft" ? KEYBOARD_STEP : -KEYBOARD_STEP));
            event.preventDefault();
          }
        }}
      />
      {children}
    </Paper>
  );
}
