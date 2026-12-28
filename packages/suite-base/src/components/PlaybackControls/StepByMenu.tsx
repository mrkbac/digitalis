// SPDX-License-Identifier: MPL-2.0

import { Suspense, lazy, useState } from "react";
import { useTranslation } from "react-i18next";

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import { useContributeCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import {
  TimelineInteractionStateStore,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { useAppConfigurationValue } from "@digitalis/suite-base/hooks";
import { ButtonBase } from "@digitalis/suite-base/ui";
import { ExpandMoreIcon, PinIcon } from "@digitalis/theme/src/icons";

import classes from "./StepByMenu.module.css";
import { stepSizeMs } from "./sharedHelpers";
import { type StepSource, pinnableStep } from "./useStepTopic";

const selectSetPinned = (store: TimelineInteractionStateStore) => store.setPinnedStep;

// Only loads when it opens: it stays out of the startup bundle
const StepByMenuList = lazy(async () => ({
  default: (await import("./StepByMenuList")).StepByMenuList,
}));

type StepByMenuProps = {
  /** What steps go by; without a topic or moments: by time */
  source: StepSource;
  disabled: boolean;
};

/** Shows what the step buttons and arrow keys step by, and pins the topic or panel they follow. */
export function StepByMenu({ source, disabled }: StepByMenuProps): React.JSX.Element {
  const { t } = useTranslation("playbackStep");
  const { t: tCommands } = useTranslation("commandPalette");
  const [defaultStepSize] = useAppConfigurationValue<number>(AppSetting.DEFAULT_STEP_SIZE);
  const [anchorEl, setAnchorEl] = useState<HTMLElement>();
  const setPinned = useTimelineInteractionState(selectSetPinned);
  const time = `${stepSizeMs(defaultStepSize)} ms`;

  const { topic, moments, isPinned } = source;
  const areEvents = moments?.kind === "events";
  const changes = moments && (moments.label ?? t(areEvents ? "events" : "stateChanges"));
  const title = areEvents
    ? t(isPinned ? "byPinnedEvents" : "byEvents")
    : changes != undefined
      ? t(isPinned ? "byPinnedChanges" : "byChanges", { name: changes })
      : topic != undefined
        ? t(isPinned ? "byPinned" : "byTopic", { topic })
        : t("byTime");

  useContributeCommands(() => {
    const step = pinnableStep(source);
    const name = changes ?? topic;
    return disabled || step == undefined || name == undefined
      ? []
      : [
          {
            id: "playback.step-by",
            title: isPinned ? tCommands("stepByPanel") : tCommands("stepByTopic", { name }),
            group: tCommands("groupPlayback"),
            keywords: ["pin", "message"],
            run: () => {
              setPinned(isPinned ? undefined : step);
            },
          },
        ];
  });

  return (
    <>
      <ButtonBase
        className={classes.button}
        disabled={disabled}
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        data-testid="step-by-button"
        onClick={(event) => {
          setAnchorEl(event.currentTarget);
        }}
      >
        {isPinned && <PinIcon color="primary" className={classes.pin} />}
        <span className={classes.label}>
          {changes ?? (topic == undefined ? time : <TopicName name={topic} />)}
        </span>
        <ExpandMoreIcon fontSize="small" />
      </ButtonBase>
      {anchorEl && (
        <Suspense>
          <StepByMenuList
            anchorEl={anchorEl}
            source={source}
            onClose={() => {
              setAnchorEl(undefined);
            }}
          />
        </Suspense>
      )}
    </>
  );
}
