// SPDX-License-Identifier: MPL-2.0

import CheckIcon from "@mui/icons-material/Check";
import { ListItemIcon, ListItemText, ListSubheader, MenuItem } from "@mui/material";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import {
  type PinnedStep,
  TimelineInteractionStateStore,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";

import type { StepSource } from "./useStepTopic";

const useStyles = makeStyles()({
  hint: { maxWidth: 320, whiteSpace: "normal" },
});

const selectSetPinned = (store: TimelineInteractionStateStore) => store.setPinnedStep;

/** The menu of StepByMenu: follow the clicked panel, or keep what `source` steps by. */
export function StepByMenuList({
  anchorEl,
  source: { topic, moments, momentsPanelId, isPinned },
  onClose,
}: {
  anchorEl: HTMLElement;
  source: StepSource;
  onClose: () => void;
}): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("playbackStep");
  const setPinned = useTimelineInteractionState(selectSetPinned);

  const choose = (pinned: PinnedStep | undefined) => () => {
    setPinned(pinned);
    onClose();
  };

  const areEvents = moments?.kind === "events";
  const current: PinnedStep | undefined =
    topic != undefined
      ? { topic }
      : momentsPanelId != undefined
        ? { panelId: momentsPanelId }
        : undefined;

  return (
    <Menu
      anchorEl={anchorEl}
      open
      onClose={onClose}
      slotProps={{ list: { dense: true } }}
      anchorOrigin={{ vertical: "top", horizontal: "left" }}
      transformOrigin={{ vertical: "bottom", horizontal: "left" }}
    >
      <ListSubheader>{t("title")}</ListSubheader>
      <MenuItem selected={!isPinned} onClick={choose(undefined)}>
        <ListItemIcon>{!isPinned && <CheckIcon fontSize="small" />}</ListItemIcon>
        <ListItemText
          className={classes.hint}
          primary={t("followPanel")}
          secondary={t("followPanelHint")}
        />
      </MenuItem>
      {current && (
        <MenuItem selected={isPinned} onClick={choose(current)}>
          <ListItemIcon>{isPinned && <CheckIcon fontSize="small" />}</ListItemIcon>
          <ListItemText
            className={classes.hint}
            primary={
              topic != undefined ? (
                <TopicName name={topic} />
              ) : (
                (moments?.label ?? t(areEvents ? "events" : "stateChanges"))
              )
            }
            secondary={t(
              topic != undefined ? "pinHint" : areEvents ? "pinEventsHint" : "pinChangesHint",
            )}
          />
        </MenuItem>
      )}
    </Menu>
  );
}
