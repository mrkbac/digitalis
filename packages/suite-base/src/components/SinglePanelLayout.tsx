// SPDX-License-Identifier: MPL-2.0

import AddIcon from "@mui/icons-material/Add";
import AppsIcon from "@mui/icons-material/Apps";
import { ButtonBase, Drawer, IconButton, Tab, Tabs, Typography } from "@mui/material";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { useLatest } from "@digitalis/hooks";
import { AddPanelMenu } from "@digitalis/suite-base/components/AppBar/AddPanelMenu";
import PanelLayout, { panelTitle } from "@digitalis/suite-base/components/PanelLayout";
import { NarrowToolbarSlotContext } from "@digitalis/suite-base/components/PanelToolbar/constants";
import {
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
  useSelectedPanels,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { useLocalStorage } from "@digitalis/suite-base/hooks/useLocalStorage";
import { useBackCloses } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { PANEL_TITLE_CONFIG_KEY, getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import { getPanelIds, movePanelInOrder } from "@digitalis/suite-base/util/layoutTree";
import { getLayoutTrees, getLeafPanelIds } from "@digitalis/suite-base/util/tabLayout";

const useStyles = makeStyles()((theme) => ({
  layout: {
    flex: "1 1 0",
    minHeight: 0,
    display: "flex",
    // No title row: the bottom bar names the panel
    "--panel-title-toolbar-space": "0px",
  },
  bar: {
    flex: "none",
    display: "flex",
    alignItems: "center",
    borderTop: `1px solid ${theme.palette.divider}`,
    backgroundColor: theme.palette.background.paper,
  },
  tabs: {
    flex: "1 1 auto",
    minWidth: 0,
    minHeight: 0,
  },
  actions: {
    flex: "none",
    display: "flex",
    alignItems: "center",
    paddingRight: theme.spacing(0.5),
    borderLeft: `1px solid ${theme.palette.divider}`,
    // Thumb-sized and apart, like the playback buttons: the panel's controls sit next to All panels
    "@media (pointer: coarse)": {
      "& .MuiIconButton-root": { minWidth: 44, minHeight: 44 },
      // The 44px box is the tap area: no extra area overlapping the neighbor
      "& .MuiIconButton-root::after": { inset: 0 },
    },
  },
  overview: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))",
    gap: theme.spacing(1),
    padding: theme.spacing(2, 2, "calc(16px + env(safe-area-inset-bottom))"),
    maxHeight: "70vh",
    overflowY: "auto",
  },
  tile: {
    flexDirection: "column",
    gap: theme.spacing(0.5),
    padding: theme.spacing(1.5, 1),
    borderRadius: theme.shape.borderRadius,
    border: `1px solid ${theme.palette.divider}`,
    fontSize: theme.typography.caption.fontSize,
    textAlign: "center",
    overflowWrap: "anywhere",
    // A long press picks the tile up: no text selection or link menu meanwhile
    userSelect: "none",
    WebkitTouchCallout: "none",
  },
  tileDragged: {
    opacity: 0.4,
  },
  tileDropTarget: {
    outline: `2px dashed ${theme.palette.primary.main}`,
    outlineOffset: 2,
  },
  tileSelected: {
    borderColor: theme.palette.primary.main,
    color: theme.palette.primary.main,
  },
  tab: {
    minHeight: 52,
    minWidth: 72,
    maxWidth: 128,
    padding: theme.spacing(0.75, 1.5),
    textTransform: "none",
    fontSize: theme.typography.caption.fontSize,
    "& > span": {
      maxWidth: "100%",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    },
  },
}));

const ADD = "add";

/** How long a finger rests on a tile before it can be dragged; moving sooner scrolls. */
const LONG_PRESS_MS = 400;

/**
 * Drag a tile (`data-tile-id`) of the returned ref's element onto another to call `onMove`: by
 * touch after a long press, so a swipe still scrolls; by mouse right away. The click that ends a
 * drag is swallowed, so dropping doesn't also open the tile.
 */
function useDragToReorder(onMove: (id: string, targetId: string) => void) {
  const [drag, setDrag] = useState<{ id: string; overId?: string }>();
  const onMoveRef = useLatest(onMove);
  const ref = useCallback(
    (container: HTMLElement | null) => {
      if (!container) {
        return;
      }
      let pending:
        | { id: string; x: number; y: number; timer?: ReturnType<typeof setTimeout> }
        | undefined;
      let active: { id: string; overId?: string } | undefined;
      let swallowClickUntil = 0;
      const tileAt = (x: number, y: number) =>
        document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-tile-id]")?.dataset.tileId;
      const start = (id: string) => {
        // It starts over its own tile: a long press released in place also swallows its click
        active = { id, overId: id };
        setDrag(active);
      };
      const moveTo = (x: number, y: number) => {
        const overId = tileAt(x, y);
        if (active && overId !== active.overId) {
          active = { ...active, overId };
          setDrag(active);
        }
      };
      const end = ({ drop }: { drop: boolean }) => {
        clearTimeout(pending?.timer);
        pending = undefined;
        if (!active) {
          return;
        }
        const overId = drop ? active.overId : undefined;
        if (overId != undefined && overId !== active.id) {
          onMoveRef.current(active.id, overId);
        }
        active = undefined;
        setDrag(undefined);
        if (overId != undefined) {
          // A release on a tile (its own too) also clicks it; one elsewhere leaves clicks alone
          swallowClickUntil = performance.now() + 500;
        }
      };
      const press = (x: number, y: number) => {
        const id = tileAt(x, y);
        return id == undefined ? undefined : { id, x, y };
      };
      const movedFar = (x: number, y: number, limit: number) =>
        pending != undefined && Math.hypot(x - pending.x, y - pending.y) > limit;

      const onTouchStart = (event: TouchEvent) => {
        const touch = event.touches[0];
        end({ drop: false });
        if (event.touches.length !== 1 || !touch) {
          return;
        }
        pending = press(touch.clientX, touch.clientY);
        if (pending) {
          const { id } = pending;
          pending.timer = setTimeout(() => {
            start(id);
          }, LONG_PRESS_MS);
        }
      };
      const onTouchMove = (event: TouchEvent) => {
        const touch = event.touches[0];
        if (!touch) {
          return;
        }
        if (active) {
          event.preventDefault(); // no scrolling while dragging
          moveTo(touch.clientX, touch.clientY);
        } else if (movedFar(touch.clientX, touch.clientY, 10)) {
          end({ drop: false }); // a swipe: let it scroll
        }
      };
      const onTouchEnd = (event: TouchEvent) => {
        // Where the finger lifted, though it may not have moved since the long press began
        const touch = event.changedTouches[0];
        if (touch) {
          moveTo(touch.clientX, touch.clientY);
        }
        end({ drop: true });
      };
      const onTouchCancel = () => {
        end({ drop: false });
      };
      const onPointerDown = (event: PointerEvent) => {
        if (event.pointerType === "mouse" && event.button === 0) {
          pending = press(event.clientX, event.clientY);
        }
      };
      const onPointerMove = (event: PointerEvent) => {
        if (event.pointerType !== "mouse") {
          return;
        }
        // Released where no pointerup reached us (outside the window): no drop
        if (event.buttons === 0) {
          end({ drop: false });
          return;
        }
        if (!active && pending && movedFar(event.clientX, event.clientY, 5)) {
          start(pending.id);
          // Moves and the release outside the overview still come here
          container.setPointerCapture(event.pointerId);
        }
        if (active) {
          moveTo(event.clientX, event.clientY);
        }
      };
      const onPointerUp = (event: PointerEvent) => {
        if (event.pointerType === "mouse") {
          end({ drop: true });
        }
      };
      const onClick = (event: MouseEvent) => {
        if (performance.now() < swallowClickUntil) {
          event.preventDefault();
          event.stopPropagation();
        }
      };
      const onContextMenu = (event: Event) => {
        if (pending || active) {
          event.preventDefault(); // the long press, not a menu
        }
      };
      const listeners: [string, (event: never) => void, AddEventListenerOptions?][] = [
        ["touchstart", onTouchStart, { passive: true }],
        ["touchmove", onTouchMove, { passive: false }],
        ["touchend", onTouchEnd],
        ["touchcancel", onTouchCancel],
        ["pointerdown", onPointerDown],
        ["pointermove", onPointerMove],
        ["pointerup", onPointerUp],
        ["click", onClick, { capture: true }],
        ["contextmenu", onContextMenu],
      ];
      for (const [type, listener, options] of listeners) {
        container.addEventListener(type, listener as EventListener, options);
      }
      return () => {
        // The drawer closed mid-drag
        clearTimeout(pending?.timer);
        setDrag(undefined);
        for (const [type, listener, options] of listeners) {
          container.removeEventListener(type, listener as EventListener, options);
        }
      };
    },
    [onMoveRef],
  );
  return { ref, drag };
}

/**
 * The layout in a narrow window: one panel at a time, with a tab bar at the bottom (in thumb reach
 * on a phone) for every panel, those inside Tab panels too. Hidden panels stop, so only what is
 * shown subscribes to data.
 */
export default function SinglePanelLayout(): React.JSX.Element {
  const { classes, cx } = useStyles();
  const { t } = useTranslation("addPanel");
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // The catalog opens over the bar, which is always on screen (the + tab may be scrolled away)
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  useBackCloses({
    open: overviewOpen,
    onClose: () => {
      setOverviewOpen(false);
    },
  });
  const panelCatalog = usePanelCatalog();
  // Selected as a string, so config writes (a camera move, every frame) don't re-render the tabs.
  const selectTabs = useCallback(
    (state: LayoutState) => {
      const data = state.selectedLayout?.data;
      const tabs = (data ? getLeafPanelIds(data) : []).map((id) => [
        id,
        panelTitle(id, data?.configById[id]?.[PANEL_TITLE_CONFIG_KEY], panelCatalog),
      ]);
      return JSON.stringify(tabs) ?? "[]";
    },
    [panelCatalog],
  );
  const tabsJson = useCurrentLayoutSelector(selectTabs);
  const panels = useMemo(
    () =>
      (JSON.parse(tabsJson) as [string, string][]).map(([id, title]) => ({
        id,
        title,
        Icon: panelCatalog.getPanelByType(getPanelTypeFromId(id))?.icon,
      })),
    [tabsJson, panelCatalog],
  );
  // Kept across reloads and reconnects, which remount the panels.
  const [chosenId, setChosenId] = useLocalStorage<string | undefined>(
    "digitalis.singlePanelLayout.shown",
    undefined,
  );
  // "Change panel" swaps in a new id at the same place, and closing a panel shows its neighbor:
  // when the chosen id is gone, keep the place it had.
  const lastIndex = useRef(0);
  const chosenIndex = panels.findIndex((panel) => panel.id === chosenId);
  const shownIndex = Math.max(
    chosenIndex !== -1 ? chosenIndex : Math.min(lastIndex.current, panels.length - 1),
    0,
  );
  const shownId = panels[shownIndex]?.id;
  useEffect(() => {
    lastIndex.current = shownIndex;
    // Remember the swapped-in panel across reloads too
    if (chosenId != undefined && shownId != undefined && shownId !== chosenId) {
      setChosenId(shownId);
    }
  }, [chosenId, setChosenId, shownId, shownIndex]);

  const bottomBar = useMemo(() => ({ slot, shownId }), [slot, shownId]);

  // A panel added (here, from a link in another panel, …) is selected: show it once it's a tab.
  const { selectedPanelIds, setSelectedPanelIds } = useSelectedPanels();
  const handledSelection = useRef(selectedPanelIds);
  useEffect(() => {
    if (selectedPanelIds === handledSelection.current) {
      return;
    }
    const id = selectedPanelIds.length === 1 ? selectedPanelIds[0] : undefined;
    if (id != undefined && !panels.some((panel) => panel.id === id)) {
      return; // not in the layout yet
    }
    handledSelection.current = selectedPanelIds;
    if (id != undefined) {
      setChosenId(id);
    }
  }, [panels, selectedPanelIds, setChosenId]);

  // Showing a panel selects it too, as a click on a tiled panel does: the settings sidebar follows,
  // and selecting the panel shown before shows it again.
  const show = useCallback(
    (id: string) => {
      setChosenId(id);
      setSelectedPanelIds([id]);
    },
    [setChosenId, setSelectedPanelIds],
  );

  // Dragging a tile in the overview moves the panel there. Tiles of one layout tree only (the root,
  // or one tab of a Tab panel): another would move panels between containers.
  const { changePanelLayout, getCurrentLayoutState } = useCurrentLayoutActions();
  const reorder = useDragToReorder((id, targetId) => {
    const data = getCurrentLayoutState().selectedLayout?.data;
    const found =
      data &&
      getLayoutTrees(data).find(({ tree }) => {
        const ids = getPanelIds(tree);
        return ids.includes(id) && ids.includes(targetId);
      });
    if (found?.tree == undefined) {
      return;
    }
    const { location } = found;
    // Keep the shown panel shown: before any pick, the first one is
    setChosenId(shownId);
    changePanelLayout({
      layout: movePanelInOrder(found.tree, id, targetId),
      tab:
        location.tabPanelId == undefined
          ? undefined
          : { panelId: location.tabPanelId, index: location.tabIndex },
    });
  });

  return (
    <NarrowToolbarSlotContext.Provider value={bottomBar}>
      <div className={classes.layout}>
        <PanelLayout onlyPanelId={shownId} />
      </div>
      <div className={classes.bar} ref={setBar}>
        <Tabs
          className={classes.tabs}
          value={shownId ?? false}
          onChange={(_event, id: string) => {
            if (id !== ADD) {
              show(id);
            }
          }}
          variant="scrollable"
          scrollButtons={false}
          aria-label="Panels"
        >
          {panels.map(({ id, title, Icon }) => (
            <Tab
              key={id}
              value={id}
              className={classes.tab}
              label={<span>{title}</span>}
              icon={Icon ? <Icon fontSize="small" /> : undefined}
              iconPosition="top"
            />
          ))}
          <Tab
            value={ADD}
            className={classes.tab}
            label={<span>{t("addPanel")}</span>}
            icon={<AddIcon fontSize="small" />}
            iconPosition="top"
            onClick={() => {
              setAddOpen(true);
            }}
          />
        </Tabs>
        <div className={classes.actions}>
          {/* The shown panel's settings, logs and actions */}
          <div ref={setSlot} />
          <IconButton
            aria-label={t("allPanels")}
            onClick={() => {
              setOverviewOpen(true);
            }}
          >
            <AppsIcon />
          </IconButton>
        </div>
      </div>
      <AddPanelMenu
        anchorEl={bar ?? undefined}
        open={addOpen}
        handleClose={() => {
          setAddOpen(false);
        }}
      />
      <Drawer
        anchor="bottom"
        open={overviewOpen}
        onClose={() => {
          setOverviewOpen(false);
        }}
      >
        <div className={classes.overview} ref={reorder.ref}>
          {panels.map(({ id, title, Icon }) => (
            <ButtonBase
              key={id}
              data-tile-id={id}
              className={cx(classes.tile, {
                [classes.tileSelected]: id === shownId,
                [classes.tileDragged]: reorder.drag?.id === id,
                [classes.tileDropTarget]:
                  reorder.drag != undefined && reorder.drag.overId === id && reorder.drag.id !== id,
              })}
              onClick={() => {
                show(id);
                setOverviewOpen(false);
              }}
            >
              {Icon && <Icon />}
              <Typography variant="inherit">{title}</Typography>
            </ButtonBase>
          ))}
          <ButtonBase
            className={classes.tile}
            onClick={() => {
              setOverviewOpen(false);
              setAddOpen(true);
            }}
          >
            <AddIcon />
            <Typography variant="inherit">{t("addPanel")}</Typography>
          </ButtonBase>
        </div>
      </Drawer>
    </NarrowToolbarSlotContext.Provider>
  );
}
