// SPDX-License-Identifier: MPL-2.0

import { Badge, ButtonBase, Tooltip } from "@mui/material";
import { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { usePanelGuideStore } from "@digitalis/suite-base/components/PanelDocs/PanelGuide";
import { SidebarItem } from "@digitalis/suite-base/components/Sidebars/types";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { EASE_OUT, NO_MOTION, duration, iconSize, radius } from "@digitalis/theme";
import { GearIcon, HelpIcon } from "@digitalis/theme/src/icons";

import { ACTIVITY_BAR_WIDTH } from "./constants";

/** One button and the space to the next. The marker of the open view travels in these steps. */
const STEP = 40;

const useStyles = makeStyles()((theme) => ({
  root: {
    flex: "none",
    width: ACTIVITY_BAR_WIDTH,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    overflowY: "auto",
    scrollbarWidth: "none",
  },
  views: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    // The marker sits behind the icons
    isolation: "isolate",
  },
  marker: {
    position: "absolute",
    top: 0,
    left: 0,
    width: 36,
    height: 36,
    zIndex: -1,
    borderRadius: radius.sheet,
    backgroundColor: theme.palette.action.selected,
    transition: `translate ${duration.slow}ms ${EASE_OUT}`,
    [NO_MOTION]: { transition: "none" },

    "&::before": {
      content: '""',
      position: "absolute",
      left: -4,
      top: 8,
      bottom: 8,
      width: 3,
      borderRadius: 1.5,
      backgroundColor: theme.palette.accent.edge,
    },
  },
  button: {
    width: 36,
    height: 36,
    marginBottom: STEP - 36,
    borderRadius: radius.sheet,
    fontSize: iconSize.large,
    color: theme.palette.text.secondary,
    transition: `color ${duration.quick}ms ease, background-color ${duration.quick}ms ease`,
    "&:hover, &[aria-pressed='true']": { color: theme.palette.text.primary },
    "&:hover:not([aria-pressed='true'])": { backgroundColor: theme.palette.action.hover },
    "&.Mui-focusVisible": {
      outline: `2px solid ${theme.palette.primary.main}`,
      outlineOffset: -2,
    },
  },
  spacer: { flex: "auto" },
}));

function ActivityButton(props: {
  label: string;
  icon: ReactNode;
  badge?: SidebarItem["badge"];
  isPressed?: boolean;
  onClick: () => void;
  "data-testid"?: string;
}): React.JSX.Element {
  const { label, icon, badge, isPressed, onClick } = props;
  const { classes } = useStyles();
  return (
    // The open view has its name as a heading, which the tooltip would cover
    <Tooltip
      title={isPressed === true ? "" : label}
      placement="right"
      enterDelay={200}
      disableInteractive
    >
      <ButtonBase
        className={classes.button}
        aria-label={label}
        aria-pressed={isPressed}
        onClick={onClick}
        data-testid={props["data-testid"]}
      >
        <Badge
          invisible={!badge}
          badgeContent={badge?.count}
          max={99}
          variant={badge && badge.count == undefined ? "dot" : "standard"}
          color={badge?.color}
        >
          {icon}
        </Badge>
      </ButtonBase>
    </Tooltip>
  );
}

/**
 * The views of the left sidebar as a column of icons, always in reach. The icon of the open view
 * closes it again. Below them: help and the app's settings.
 */
export function ActivityBar<K extends string>(props: {
  items: Map<K, SidebarItem>;
  selectedKey: K | undefined;
  onSelect: (key: K | undefined) => void;
}): React.JSX.Element {
  const { items, selectedKey, onSelect } = props;
  const { classes } = useStyles();
  const { t } = useTranslation("workspace");
  const { dialogActions } = useWorkspaceActions();
  const showGuide = usePanelGuideStore((state) => state.show);
  const selectedIndex = [...items.keys()].findIndex((key) => key === selectedKey);

  return (
    <nav className={classes.root} aria-label={t("activityBar")} data-testid="activity-bar">
      <div className={classes.views}>
        {selectedIndex >= 0 && (
          <div className={classes.marker} style={{ translate: `0 ${selectedIndex * STEP}px` }} />
        )}
        {Array.from(items, ([key, item]) => {
          const Icon = item.icon;
          return (
            <ActivityButton
              key={key}
              label={item.title}
              icon={Icon && <Icon fontSize="inherit" />}
              badge={item.badge}
              isPressed={key === selectedKey}
              onClick={() => {
                onSelect(key === selectedKey ? undefined : key);
              }}
              data-testid={`${key}-left`}
            />
          );
        })}
      </div>
      <div className={classes.spacer} />
      <ActivityButton
        label={t("guide")}
        icon={<HelpIcon fontSize="inherit" />}
        onClick={() => {
          showGuide();
        }}
      />
      <ActivityButton
        label={t("settings")}
        icon={<GearIcon fontSize="inherit" />}
        onClick={() => {
          dialogActions.preferences.open();
        }}
      />
    </nav>
  );
}
