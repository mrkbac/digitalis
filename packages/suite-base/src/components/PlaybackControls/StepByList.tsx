// SPDX-License-Identifier: MPL-2.0

import CheckIcon from "@mui/icons-material/Check";
import { ListItemIcon, ListItemText, ListSubheader, MenuItem, MenuList } from "@mui/material";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { TopicName } from "@digitalis/suite-base/components/TopicName";
import {
  TimelineInteractionStateStore,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";

const useStyles = makeStyles()({
  hint: { maxWidth: 320, whiteSpace: "normal" },
});

const selectSetPinned = (store: TimelineInteractionStateStore) => store.setPinnedStepTopic;

/** What steps go by: the clicked panel, or `topic` whichever panel is clicked. */
export function StepByList({
  topic,
  isPinned,
  onChosen,
}: {
  topic: string | undefined;
  isPinned: boolean;
  onChosen?: () => void;
}): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("playbackStep");
  const setPinned = useTimelineInteractionState(selectSetPinned);

  const choose = (pinned: string | undefined) => () => {
    setPinned(pinned);
    onChosen?.();
  };

  return (
    <MenuList dense autoFocusItem={onChosen != undefined} data-testid="step-by-list">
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
    </MenuList>
  );
}
