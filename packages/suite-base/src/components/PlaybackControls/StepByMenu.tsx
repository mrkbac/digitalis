// SPDX-License-Identifier: MPL-2.0

import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import PushPinIcon from "@mui/icons-material/PushPin";
import { ButtonBase } from "@mui/material";
import { Suspense, lazy, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import { Popover } from "@digitalis/suite-base/components/BackClosable";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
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
  pin: { fontSize: "1.2em" },
  label: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
}));

// Only loads when it opens: it stays out of the startup bundle
const StepByList = lazy(async () => ({
  default: (await import("./StepByList")).StepByList,
}));

type StepByMenuProps = {
  /** The topic steps follow; undefined: they go by time */
  topic: string | undefined;
  isPinned: boolean;
  disabled: boolean;
};

/** Shows what the step buttons and arrow keys step by, and pins the topic they follow. */
export function StepByMenu({ topic, isPinned, disabled }: StepByMenuProps): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("playbackStep");
  const [defaultStepSize] = useAppConfigurationValue<number>(AppSetting.DEFAULT_STEP_SIZE);
  const [anchorEl, setAnchorEl] = useState<HTMLElement>();
  const time = `${stepSizeMs(defaultStepSize)} ms`;

  const close = () => {
    setAnchorEl(undefined);
  };
  const title = topic == undefined ? t("byTime") : t(isPinned ? "byPinned" : "byTopic", { topic });

  return (
    <>
      <ButtonBase
        className={classes.button}
        disabled={disabled}
        title={title}
        aria-label={title}
        aria-haspopup="dialog"
        data-testid="step-by-button"
        onClick={(event) => {
          setAnchorEl(event.currentTarget);
        }}
      >
        {isPinned && <PushPinIcon color="primary" className={classes.pin} />}
        <span className={classes.label}>
          {topic == undefined ? time : <TopicName name={topic} />}
        </span>
        <ArrowDropDownIcon fontSize="small" />
      </ButtonBase>
      {anchorEl && (
        // Around the popover, which measures its content once, when it opens
        <Suspense>
          <Popover
            anchorEl={anchorEl}
            open
            onClose={close}
            anchorOrigin={{ vertical: "top", horizontal: "left" }}
            transformOrigin={{ vertical: "bottom", horizontal: "left" }}
          >
            <StepByList topic={topic} isPinned={isPinned} onChosen={close} />
          </Popover>
        </Suspense>
      )}
    </>
  );
}
