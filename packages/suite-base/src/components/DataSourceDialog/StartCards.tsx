// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { useTranslation } from "react-i18next";

import { useShowCompareDialog } from "@digitalis/suite-base/components/Compare/compareDialogStore";
import { usePanelGuideStore } from "@digitalis/suite-base/components/PanelDocs/PanelGuide";
import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { LIVE_ROBOT_SOURCE_ID } from "@digitalis/suite-base/dataSources/constants";
import { ButtonBase, Typography } from "@digitalis/suite-base/ui";
import { useSourcePick } from "@digitalis/suite-base/util/sourcePick";
import {
  DatabaseIcon,
  FolderOpenIcon,
  HelpIcon,
  RobotIcon,
  SplitColumnsIcon,
} from "@digitalis/theme/src/icons";

import classes from "./StartCards.module.css";

/** The first things to do on the start page, each with a word on what it does. */
export function StartCards(): React.JSX.Element {
  const { t } = useTranslation("openDialog");
  const { dialogActions } = useWorkspaceActions();
  const showCompare = useShowCompareDialog();
  const { availableSources, selectSource } = usePlayerSelection();
  const picking = useSourcePick((state) => state.pick != undefined);

  const cards = [
    {
      title: t("openLocalFiles"),
      hint: t("openLocalFilesHint"),
      Icon: FolderOpenIcon,
      onClick: () => {
        dialogActions.dataSource.open("file");
      },
    },
    // Already picking a recording for a comparison: starting another would drop its rows
    ...(picking
      ? []
      : [
          {
            title: t("compareRecordings"),
            hint: t("compareRecordingsHint"),
            Icon: SplitColumnsIcon,
            onClick: showCompare,
          },
        ]),
    {
      title: t("exploreSampleData"),
      hint: t("exploreSampleDataHint"),
      Icon: DatabaseIcon,
      onClick: () => {
        dialogActions.dataSource.open("demo");
      },
    },
    // A comparison takes recordings only
    ...(picking || !availableSources.some(({ id }) => id === LIVE_ROBOT_SOURCE_ID)
      ? []
      : [
          {
            title: t("tryLiveRobot"),
            hint: t("tryLiveRobotHint"),
            Icon: RobotIcon,
            onClick: () => {
              void selectSource(LIVE_ROBOT_SOURCE_ID);
              dialogActions.dataSource.close();
            },
          },
        ]),
    {
      title: t("openPanelGuide"),
      hint: t("openPanelGuideHint"),
      Icon: HelpIcon,
      onClick: () => {
        usePanelGuideStore.getState().show();
      },
    },
  ];

  return (
    <div className={classes.root}>
      {cards.map(({ title, hint, Icon, onClick }) => (
        <ButtonBase key={title} className={classes.card} onClick={onClick}>
          <span className={cx(classes.icon, "card-icon")}>
            <Icon fontSize="inherit" />
          </span>
          <span>
            <Typography variant="subtitle2" component="div">
              {title}
            </Typography>
            <Typography
              className={classes.hint}
              variant="caption"
              component="div"
              color="textSecondary"
            >
              {hint}
            </Typography>
          </span>
        </ButtonBase>
      ))}
    </div>
  );
}
