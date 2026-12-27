// SPDX-License-Identifier: MPL-2.0

import { ListItemIcon, ListItemText, ListSubheader, MenuItem } from "@mui/material";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import {
  TimelineInteractionStateStore,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { CheckIcon } from "@digitalis/theme/src/icons";

const useStyles = makeStyles()({
  hint: { maxWidth: 320, whiteSpace: "normal" },
});

const selectSetPinned = (store: TimelineInteractionStateStore) => store.setPinnedStepTopic;

/** The menu of StepByMenu: follow the clicked panel, or keep `topic`. */
export function StepByMenuList({
  anchorEl,
  topic,
  isPinned,
  onClose,
}: {
  anchorEl: HTMLElement;
  topic: string | undefined;
  isPinned: boolean;
  onClose: () => void;
}): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("playbackStep");
  const setPinned = useTimelineInteractionState(selectSetPinned);

  const choose = (pinned: string | undefined) => () => {
    setPinned(pinned);
    onClose();
  };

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
      {topic != undefined && (
        <MenuItem selected={isPinned} onClick={choose(topic)}>
          <ListItemIcon>{isPinned && <CheckIcon fontSize="small" />}</ListItemIcon>
          <ListItemText
            className={classes.hint}
            primary={<TopicName name={topic} />}
            secondary={t("pinHint")}
          />
        </MenuItem>
      )}
    </Menu>
  );
}
