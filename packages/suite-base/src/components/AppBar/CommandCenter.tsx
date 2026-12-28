// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { useTranslation } from "react-i18next";

import { useCommandPaletteStore } from "@digitalis/suite-base/components/CommandPalette/CommandPaletteHost";
import { APP_SHORTCUTS } from "@digitalis/suite-base/components/KeyboardShortcuts/appShortcuts";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { selectPlayerPresence } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { ButtonBase, Tooltip } from "@digitalis/suite-base/ui";
import { shortcutLabel } from "@digitalis/suite-base/util/keyboardShortcuts";
import { iconSize } from "@digitalis/theme";
import { SearchIcon } from "@digitalis/theme/src/icons";

import classes from "./CommandCenter.module.css";
import { DataSource } from "./DataSource";

/** The middle of the app bar: what is open, and the way to everything else. */
export function CommandCenter(): React.JSX.Element {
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
          className={cx(classes.palette, !hasSource && classes.wide)}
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
