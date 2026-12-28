// SPDX-License-Identifier: MPL-2.0

import { ButtonBase, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { useShowCompareDialog } from "@digitalis/suite-base/components/Compare/compareDialogStore";
import { usePanelGuideStore } from "@digitalis/suite-base/components/PanelDocs/PanelGuide";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useSourcePick } from "@digitalis/suite-base/util/sourcePick";
import { duration, iconSize, radius } from "@digitalis/theme";
import {
  DatabaseIcon,
  FolderOpenIcon,
  HelpIcon,
  SplitColumnsIcon,
} from "@digitalis/theme/src/icons";

const useStyles = makeStyles()((theme) => ({
  root: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
    gap: theme.spacing(1),
    [theme.breakpoints.down("sm")]: { gridTemplateColumns: "1fr 1fr" },
  },
  card: {
    justifyContent: "flex-start",
    textAlign: "start",
    gap: theme.spacing(1.5),
    padding: theme.spacing(1.5),
    borderRadius: radius.sheet,
    backgroundColor: theme.palette.background.side,
    boxShadow: theme.palette.elevation.sheet,
    transition: `background-color ${duration.quick}ms ease`,
    "&:hover": { backgroundColor: theme.palette.background.strip },
    "&:hover .card-icon": {
      color: theme.palette.accent.onFill,
      backgroundColor: theme.palette.accent.fill,
    },
    "&.Mui-focusVisible": { outline: `2px solid ${theme.palette.primary.main}` },
    [theme.breakpoints.down("sm")]: { gap: theme.spacing(1), padding: theme.spacing(1) },
  },
  // Leaves a phone's screen to the search results below
  hint: { [theme.breakpoints.down("sm")]: { display: "none" } },
  icon: {
    flex: "none",
    display: "grid",
    placeItems: "center",
    width: 36,
    height: 36,
    fontSize: iconSize.large,
    borderRadius: radius.control,
    backgroundColor: theme.palette.action.hover,
    transition: `color ${duration.quick}ms ease, background-color ${duration.quick}ms ease`,
  },
}));

/** The first things to do on the start page, each with a word on what it does. */
export function StartCards(): React.JSX.Element {
  const { classes, cx } = useStyles();
  const { t } = useTranslation("openDialog");
  const { dialogActions } = useWorkspaceActions();
  const showCompare = useShowCompareDialog();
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
