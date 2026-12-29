// SPDX-License-Identifier: MPL-2.0

import { useTranslation } from "react-i18next";

import { LichtblickLogo } from "@digitalis/suite-base/components/LichtblickLogo";
import { isInstalledApp, useInstallPrompt } from "@digitalis/suite-base/hooks/useInstallPrompt";
import { useLocalStorage } from "@digitalis/suite-base/hooks/useLocalStorage";
import { Button, IconButton, Tooltip, Typography } from "@digitalis/suite-base/ui";
import { CloseIcon } from "@digitalis/theme/src/icons";

import classes from "./InstallOffer.module.css";

const DISMISSED_KEY = "digitalis.install-offer.dismissed";

/** The browsers of Apple can install the app too, but only from their own menu. */
function appleHint(): "installHintIos" | "installHintMacSafari" | undefined {
  // A frame can't be installed, and a web view inside another app names no "Safari"
  if (isInstalledApp() || window.top !== window || !navigator.userAgent.includes("Safari/")) {
    return undefined;
  }
  // An iPad says it is a Mac, but no Mac has a touch screen
  const isMac = navigator.userAgent.includes("Macintosh");
  if (/iPhone|iPad/.test(navigator.userAgent) || (isMac && navigator.maxTouchPoints > 1)) {
    return "installHintIos";
  }
  // Only Safari has "Version/", and it has web apps since version 17
  const version = /Version\/(\d+)/.exec(navigator.userAgent)?.[1];
  return isMac && Number(version) >= 17 ? "installHintMacSafari" : undefined;
}

/**
 * Offers to install the app, once the browser allows it. Whatever the answer is, it doesn't ask
 * again; the app menu keeps the action.
 */
export function InstallOffer(): React.JSX.Element | undefined {
  const { t } = useTranslation("openDialog");
  const [dismissed, setDismissed] = useLocalStorage(DISMISSED_KEY, false);
  const install = useInstallPrompt();
  const hint = install
    ? navigator.userAgent.includes("Android")
      ? "installHintMobile"
      : "installHint"
    : appleHint();

  if (dismissed || !hint) {
    return undefined;
  }

  return (
    <section className={classes.root} aria-label={t("installTitle")}>
      <LichtblickLogo className={classes.logo} />
      <div className={classes.text}>
        <Typography variant="subtitle2" component="div">
          {t("installTitle")}
        </Typography>
        <Typography variant="caption" component="div" color="textSecondary">
          {t(hint)}
        </Typography>
      </div>
      {install && (
        <Button
          variant="outlined"
          onClick={() => {
            setDismissed(true);
            install();
          }}
        >
          {t("install")}
        </Button>
      )}
      <Tooltip title={t("dismiss")}>
        <IconButton
          size="small"
          aria-label={t("dismiss")}
          onClick={() => {
            setDismissed(true);
          }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </section>
  );
}
