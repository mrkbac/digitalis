// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { AddPanelMenu } from "@digitalis/suite-base/components/AppBar/AddPanelMenu";
import { Drawer } from "@digitalis/suite-base/components/BackClosable";
import PanelLayout, { panelTitle } from "@digitalis/suite-base/components/PanelLayout";
import { NarrowToolbarSlotContext } from "@digitalis/suite-base/components/PanelToolbar/constants";
import { useShownPanelStore } from "@digitalis/suite-base/components/shownPanelStore";
import { useDragToReorder } from "@digitalis/suite-base/components/useDragToReorder";
import {
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
  useSelectedPanels,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import {
  WorkspaceContextStore,
  useWorkspaceStore,
} from "@digitalis/suite-base/context/Workspace/WorkspaceContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useLocalStorage } from "@digitalis/suite-base/hooks/useLocalStorage";
import { ButtonBase, IconButton, Tab, Tabs, Typography } from "@digitalis/suite-base/ui";
import { PANEL_TITLE_CONFIG_KEY, getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import { getPanelIds, movePanelInOrder } from "@digitalis/suite-base/util/layoutTree";
import { getLayoutTrees, getLeafPanelIds } from "@digitalis/suite-base/util/tabLayout";
import { AddIcon, AppsIcon } from "@digitalis/theme/src/icons";

import classes from "./SinglePanelLayout.module.css";

const ADD = "add";

/** What a sidebar page over the panels shows: settings follow the panel, the rest hides it. */
const selectSidebarPage = ({ sidebars: { left, right } }: WorkspaceContextStore) =>
  left.open && left.item === "panel-settings"
    ? "settings"
    : left.open || right.open
      ? "other"
      : undefined;

/**
 * The layout in a narrow window: one panel at a time, with a tab bar at the bottom (in thumb reach
 * on a phone) for every panel, those inside Tab panels too. Hidden panels stop, so only what is
 * shown subscribes to data.
 *
 * The tab bar goes into `barContainer`, outside the area a sidebar covers, once that is mounted.
 */
export default function SinglePanelLayout({
  barContainer,
}: {
  barContainer?: HTMLElement | null;
}): React.JSX.Element {
  const { t } = useTranslation("addPanel");
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // The catalog opens over the bar, which is always on screen (the + tab may be scrolled away)
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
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
  const tileIds = useMemo(() => new Set(panels.map((panel) => panel.id)), [panels]);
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

  // The settings sidebar opens on the shown panel
  useLayoutEffect(() => {
    useShownPanelStore.setState({ shownPanelId: shownId });
    return () => {
      useShownPanelStore.setState({ shownPanelId: undefined });
    };
  }, [shownId]);

  const bottomBar = useMemo(() => ({ slot, shownId }), [slot, shownId]);

  // A panel added (here, from a link in another panel, …) is selected: show it once it's a tab.
  // So is the panel selected while the window was still wide.
  const { selectedPanelIds, setSelectedPanelIds } = useSelectedPanels();
  const handledSelection = useRef<readonly string[] | undefined>(undefined);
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
  // Any other sidebar page closes, or the panel would stay hidden. So do the settings when their
  // own panel is picked again: a second tap shows what changed.
  const sidebarPage = useWorkspaceStore(selectSidebarPage);
  const { sidebarActions } = useWorkspaceActions();
  const closeSidebars = useCallback(() => {
    sidebarActions.left.setOpen(false);
    sidebarActions.right.setOpen(false);
  }, [sidebarActions]);
  const show = useCallback(
    (id: string) => {
      setChosenId(id);
      setSelectedPanelIds([id]);
      if (sidebarPage === "other" || (sidebarPage === "settings" && id === shownId)) {
        closeSidebars();
      }
    },
    [closeSidebars, setChosenId, setSelectedPanelIds, shownId, sidebarPage],
  );

  // Dragging a tile in the overview moves the panel there. Tiles of one layout tree only (the root,
  // or one tab of a Tab panel): another would move panels between containers.
  const { changePanelLayout, getCurrentLayoutState } = useCurrentLayoutActions();
  const treeWith = useCallback(
    (id: string, targetId: string) => {
      const data = getCurrentLayoutState().selectedLayout?.data;
      return data
        ? getLayoutTrees(data).find(({ tree }) => {
            const ids = getPanelIds(tree);
            return ids.includes(id) && ids.includes(targetId);
          })
        : undefined;
    },
    [getCurrentLayoutState],
  );
  const reorder = useDragToReorder({
    canMove: (id, targetId) => treeWith(id, targetId)?.tree != undefined,
    onMove: (id, targetId) => {
      const found = treeWith(id, targetId);
      if (found?.tree == undefined) {
        return;
      }
      const { location } = found;
      // Keep the shown panel shown: before any pick, the first one is
      setChosenId(shownId);
      changePanelLayout({
        // Only tiles shift: a Tab panel between them keeps its place, and its tiles theirs
        layout: movePanelInOrder(found.tree, id, targetId, (other) => tileIds.has(other)),
        tab:
          location.tabPanelId == undefined
            ? undefined
            : { panelId: location.tabPanelId, index: location.tabIndex },
      });
    },
  });
  // While dragging, the tiles show the order a drop would make
  const tiles = useMemo(() => {
    const order = reorder.drag?.order;
    if (!order) {
      return panels;
    }
    const byId = new Map(panels.map((panel) => [panel.id, panel]));
    return order.flatMap((id) => byId.get(id) ?? []);
  }, [panels, reorder.drag?.order]);

  const tabBar = (
    <div className={classes.bar} ref={setBar}>
      <Tabs
        className={classes.tabs}
        value={shownId ?? false}
        variant="scrollable"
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
            // Not the strip's onChange, which leaves out a tap on the selected tab
            onClick={() => {
              show(id);
            }}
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
        <div ref={setSlot} className={classes.panelActions} />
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
  );

  return (
    <NarrowToolbarSlotContext.Provider value={bottomBar}>
      <div className={classes.layout}>
        <PanelLayout onlyPanelId={shownId} />
      </div>
      {barContainer ? createPortal(tabBar, barContainer) : tabBar}
      <AddPanelMenu
        anchorEl={bar ?? undefined}
        open={addOpen}
        onAdd={() => {
          if (sidebarPage === "other") {
            closeSidebars();
          }
        }}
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
          {tiles.map(({ id, title, Icon }) => (
            <ButtonBase
              key={id}
              data-tile-id={id}
              className={cx(
                classes.tile,
                id === shownId && classes.tileSelected,
                reorder.pressingId === id && classes.tilePressing,
                reorder.drag?.id === id && classes.tileLifted,
                reorder.drag != undefined &&
                  reorder.drag.id !== id &&
                  reorder.drag.allowed.has(id) &&
                  classes.tileWobbling,
                reorder.drag != undefined &&
                  !reorder.drag.allowed.has(id) &&
                  classes.tileUnavailable,
              )}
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
            className={cx(classes.tile, reorder.drag != undefined && classes.tileUnavailable)}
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
