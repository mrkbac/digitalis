// SPDX-License-Identifier: MPL-2.0

import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import CheckIcon from "@mui/icons-material/Check";
import PushPinIcon from "@mui/icons-material/PushPin";
import { ButtonBase, ListItemIcon, ListItemText, ListSubheader, MenuItem } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import {
  TimelineInteractionStateStore,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { useAppConfigurationValue } from "@digitalis/suite-base/hooks";

import { stepSizeMs } from "./sharedHelpers";

const useStyles = makeStyles()((theme) => ({
  button: {
    minWidth: 0,
    maxWidth: "100%",
    height: 28,
    gap: theme.spacing(0.5),
    padding: theme.spacing(0, 0.5, 0, 1),
    borderRadius: theme.shape.borderRadius,
    fontFamily: "inherit",
    fontSize: theme.typography.body2.fontSize,
    color: theme.palette.text.secondary,
    "&:focus-visible": { backgroundColor: theme.palette.action.hover },
    // Not on a touch screen, where it stays after a tap
    "@media (hover: hover)": {
      "&:hover": { backgroundColor: theme.palette.action.hover },
    },
    "& svg": { flexShrink: 0 },
  },
  compact: {
    height: 18,
    // Under the first digit of the time
    padding: theme.spacing(0, 1),
    justifyContent: "flex-start",
    fontSize: theme.typography.caption.fontSize,
    // Finger-sized to the bottom, over the bar's empty rim
    "&::before": { content: '""', position: "absolute", inset: "0 0 -8px" },
  },
  pin: { fontSize: "1.2em" },
  label: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  hint: { maxWidth: 320, whiteSpace: "normal" },
}));

const selectSetPinned = (store: TimelineInteractionStateStore) => store.setPinnedStepTopic;

type StepByMenuProps = {
  /** The topic steps follow; undefined: they go by time */
  topic: string | undefined;
  isPinned: boolean;
  /** As a small caption, for a phone's playback bar */
  compact: boolean;
  disabled: boolean;
};

/** Shows what the step buttons and arrow keys step by, and pins the topic they follow. */
export function StepByMenu({
  topic,
  isPinned,
  compact,
  disabled,
}: StepByMenuProps): React.JSX.Element | undefined {
  const { classes, cx } = useStyles();
  const { t } = useTranslation("playbackStep");
  const setPinned = useTimelineInteractionState(selectSetPinned);
  const [defaultStepSize] = useAppConfigurationValue<number>(AppSetting.DEFAULT_STEP_SIZE);
  const [anchorEl, setAnchorEl] = useState<HTMLElement>();
  const time = `${stepSizeMs(defaultStepSize)} ms`;

  // A phone's bar stays as calm as it was while steps go by time
  if (compact && topic == undefined) {
    return undefined;
  }

  const choose = (pinned: string | undefined) => () => {
    setPinned(pinned);
    setAnchorEl(undefined);
  };
  const title = topic == undefined ? t("byTime") : t(isPinned ? "byPinned" : "byTopic", { topic });

  return (
    <>
      <ButtonBase
        className={cx(classes.button, { [classes.compact]: compact })}
        disabled={disabled}
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        data-testid="step-by-button"
        onClick={(event) => {
          setAnchorEl(event.currentTarget);
        }}
      >
        {isPinned && <PushPinIcon color="primary" className={classes.pin} />}
        <span className={classes.label}>
          {topic == undefined ? time : <TopicName name={topic} />}
        </span>
        <ArrowDropDownIcon fontSize={compact ? "inherit" : "small"} />
      </ButtonBase>
      <Menu
        anchorEl={anchorEl}
        open={anchorEl != undefined}
        onClose={() => {
          setAnchorEl(undefined);
        }}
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
    </>
  );
}
