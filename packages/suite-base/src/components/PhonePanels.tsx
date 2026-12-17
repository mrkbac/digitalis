// SPDX-License-Identifier: MPL-2.0

import { Tab, Tabs } from "@mui/material";
import { useEffect, useMemo } from "react";
import { makeStyles } from "tss-react/mui";

import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { selectPlayerPresence } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import PanelLayout, { panelTitle } from "@digitalis/suite-base/components/PanelLayout";
import {
  LayoutState,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { useLocalStorage } from "@digitalis/suite-base/hooks/useLocalStorage";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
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

const selectLayoutData = (state: LayoutState) => state.selectedLayout?.data;

/**
 * Keeps the screen on while `active`: a phone held up next to a robot must not dim mid-run. The
 * browser drops the lock whenever the page is hidden, so it is asked for again on return.
 */
function useScreenWakeLock({ active }: { active: boolean }): void {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) {
      return undefined;
    }
    let lock: WakeLockSentinel | undefined;
    let stopped = false;
    const request = () => {
      if (document.visibilityState !== "visible") {
        return;
      }
      navigator.wakeLock
        .request("screen")
        .then((sentinel) => {
          if (stopped) {
            void sentinel.release();
          } else {
            lock = sentinel;
          }
        })
        // Denied (e.g. battery saver): the screen just dims as usual.
        .catch(() => {});
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release();
    };
  }, [active]);
}

/**
 * The phone UI of the layout: one panel at a time, filling the screen, with a tab bar at the bottom
 * (in thumb reach) to switch between every panel of the layout, those inside Tab panels included.
 * Panels not shown stop after a moment, so the phone subscribes only to what it shows.
 */
export default function PhonePanels(): React.JSX.Element {
  const { classes } = useStyles();
  const panelCatalog = usePanelCatalog();
  const data = useCurrentLayoutSelector(selectLayoutData);
  const panels = useMemo(
    () =>
      (data ? getAllPanelIds(data) : [])
        .filter((id) => !isContainerPanel(id))
        .map((id) => ({
          id,
          title: panelTitle(id, data?.configById[id]?.[PANEL_TITLE_CONFIG_KEY], panelCatalog),
          Icon: panelCatalog.getPanelByType(getPanelTypeFromId(id))?.icon,
        })),
    [data, panelCatalog],
  );
  // Kept across reloads and reconnects, which remount the panels.
  const [chosenId, setChosenId] = useLocalStorage<string | undefined>(
    "digitalis.phone.shownPanel",
    undefined,
  );
  const shownId = panels.find((panel) => panel.id === chosenId)?.id ?? panels[0]?.id;
  useScreenWakeLock({
    active: useMessagePipeline(selectPlayerPresence) === PlayerPresence.PRESENT,
  });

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
