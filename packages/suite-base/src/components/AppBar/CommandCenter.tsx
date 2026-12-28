// SPDX-License-Identifier: MPL-2.0

import { ButtonBase, Tooltip } from "@mui/material";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { useCommandPaletteStore } from "@digitalis/suite-base/components/CommandPalette/CommandPaletteHost";
import { APP_SHORTCUTS } from "@digitalis/suite-base/components/KeyboardShortcuts/appShortcuts";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { selectPlayerPresence } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { shortcutLabel } from "@digitalis/suite-base/util/keyboardShortcuts";
import { controlHeight, fontSize, iconSize, radius } from "@digitalis/theme";
import { SearchIcon } from "@digitalis/theme/src/icons";

import { DataSource } from "./DataSource";

const useStyles = makeStyles()((theme) => ({
  root: {
    position: "relative",
    isolation: "isolate",
    display: "flex",
    alignItems: "center",
    height: controlHeight.base,
    width: "min(520px, 38vw)",
    margin: 1,
    borderRadius: radius.sheet,
    backgroundColor: theme.palette.background.strip,
    boxShadow: theme.palette.elevation.sheet,
    overflow: "hidden",
  },
  source: {
    flex: "auto",
    minWidth: 0,
    // Lies over the search, which takes every click beside the controls
    zIndex: 1,
    pointerEvents: "none",
    "& button": { pointerEvents: "auto" },
  },
  palette: {
    alignSelf: "stretch",
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.75),
    padding: theme.spacing(0, 0.75, 0, 1),
    color: theme.palette.text.secondary,
    fontFamily: "inherit",
    fontSize: fontSize.base,
    // The whole pill, also beside the name of the source
    position: "static",
    "&::before": { content: '""', position: "absolute", inset: 0, zIndex: -1 },
    "&:hover, &.Mui-focusVisible": { color: theme.palette.text.primary },
    "&:hover::before, &.Mui-focusVisible::before": {
      backgroundColor: theme.palette.action.hover,
    },
  },
  // Without a source the whole pill is the search
  wide: { flex: "auto", justifyContent: "flex-start" },
  label: { flex: "auto", textAlign: "start" },
  key: {
    font: "inherit",
    fontSize: fontSize.small,
    padding: theme.spacing(0.25, 0.5),
    borderRadius: radius.item,
    backgroundColor: theme.palette.action.hover,
    color: theme.palette.text.primary,
  },
}));

/** The middle of the app bar: what is open, and the way to everything else. */
export function CommandCenter(): React.JSX.Element {
  const { classes, cx } = useStyles();
  const { t } = useTranslation("appBar");
  const show = useCommandPaletteStore((state) => state.show);
  const shortcut = shortcutLabel(APP_SHORTCUTS, "app.commandPalette");
  const hasSource = useMessagePipeline(selectPlayerPresence) !== PlayerPresence.NOT_PRESENT;

  return (
    <div className={classes.root} data-testid="command-center">
      {hasSource && (
        <div className={classes.source}>
          <DataSource />
        </div>
      )}
      <Tooltip title={hasSource ? t("commandPalette") : undefined}>
        <ButtonBase
          className={cx(classes.palette, { [classes.wide]: !hasSource })}
          aria-label={hasSource ? `${t("commandPalette")} (${shortcut})` : undefined}
          onClick={show}
        >
          <SearchIcon style={{ fontSize: iconSize.small }} />
          {!hasSource && <span className={classes.label}>{t("searchCommands")}</span>}
          <kbd className={classes.key}>{shortcut}</kbd>
        </ButtonBase>
      </Tooltip>
    </div>
  );
}
