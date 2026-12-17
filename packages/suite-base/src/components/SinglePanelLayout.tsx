// SPDX-License-Identifier: MPL-2.0

import { Tab, Tabs } from "@mui/material";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { makeStyles } from "tss-react/mui";

import PanelLayout, { panelTitle } from "@digitalis/suite-base/components/PanelLayout";
import {
  LayoutState,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { useLocalStorage } from "@digitalis/suite-base/hooks/useLocalStorage";
import { PANEL_TITLE_CONFIG_KEY, getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import { getAllPanelIds, isContainerPanel } from "@digitalis/suite-base/util/tabLayout";

const useStyles = makeStyles()((theme) => ({
  layout: {
    flex: "1 1 0",
    minHeight: 0,
    display: "flex",
  },
  tabs: {
    flex: "none",
    minHeight: 0,
    borderTop: `1px solid ${theme.palette.divider}`,
    backgroundColor: theme.palette.background.paper,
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

/**
 * The layout in a narrow window: one panel at a time, with a tab bar at the bottom (in thumb reach
 * on a phone) for every panel, those inside Tab panels too. Hidden panels stop, so only what is
 * shown subscribes to data.
 */
export default function SinglePanelLayout(): React.JSX.Element {
  const { classes } = useStyles();
  const panelCatalog = usePanelCatalog();
  // Selected as a string, so config writes (a camera move, every frame) don't re-render the tabs.
  const selectTabs = useCallback(
    (state: LayoutState) => {
      const data = state.selectedLayout?.data;
      const tabs = (data ? getAllPanelIds(data) : [])
        .filter((id) => !isContainerPanel(id))
        .map((id) => [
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

  return (
    <>
      <div className={classes.layout}>
        <PanelLayout onlyPanelId={shownId} />
      </div>
      {panels.length > 1 && (
        <Tabs
          className={classes.tabs}
          value={shownId}
          onChange={(_event, id: string) => {
            setChosenId(id);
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
        </Tabs>
      )}
    </>
  );
}
