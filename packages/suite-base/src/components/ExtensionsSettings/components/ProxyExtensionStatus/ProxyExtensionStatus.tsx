// SPDX-License-Identifier: MPL-2.0

import { useEffect, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useStore } from "zustand";

import Stack from "@digitalis/suite-base/components/Stack";
import {
  canInstallProxyExtension,
  checkProxyExtension,
  relayedUrls,
  type ProxyExtensionState,
} from "@digitalis/suite-base/players/proxyExtension";
import { PROXY_EXTENSION_URL, PROXY_ORIGINS } from "@digitalis/suite-base/players/wsProxyOrigins";
import { Button, Link, Typography } from "@digitalis/suite-base/ui";
import { iconSize } from "@digitalis/theme";
import {
  CheckIcon,
  InfoIcon,
  OpenInNewIcon,
  SyncIcon,
  WarningIcon,
} from "@digitalis/theme/src/icons";

import classes from "./ProxyExtensionStatus.module.css";

type Shown = ProxyExtensionState | "checking" | "unavailable" | "elsewhere";

const TITLES = {
  checking: "proxyChecking",
  working: "proxyWorking",
  duplicate: "proxyDuplicate",
  needsReload: "proxyNeedsReload",
  notResponding: "proxyNotResponding",
  notFound: "proxyNotFound",
  unavailable: "proxyUnavailable",
  elsewhere: "proxyElsewhere",
} as const satisfies Record<Shown, string>;

/** The extension's state, checked again whenever the user comes back to the page. */
function useProxyExtensionState(): ProxyExtensionState | undefined {
  const [state, setState] = useState<ProxyExtensionState>();
  useEffect(() => {
    if (!PROXY_ORIGINS.has(window.location.origin)) {
      return;
    }
    let latest = 0;
    const check = async () => {
      const current = ++latest;
      const result = await checkProxyExtension();
      if (current === latest) {
        setState(result);
      }
    };
    const onFocus = () => void check();
    onFocus();
    window.addEventListener("focus", onFocus);
    return () => {
      latest = -1;
      window.removeEventListener("focus", onFocus);
    };
  }, []);
  return state;
}

function StatusIcon({ shown }: { shown: Shown }): React.JSX.Element {
  switch (shown) {
    case "working":
      return <CheckIcon fontSize="small" color="success" />;
    case "duplicate":
    case "needsReload":
    case "notResponding":
      return <WarningIcon fontSize="small" color="warning" />;
    case "checking":
    case "notFound":
    case "unavailable":
    case "elsewhere":
      return <InfoIcon fontSize="small" color="action" />;
  }
}

/**
 * Whether the extension that relays ws:// and http:// is installed and works. Shows nothing on an
 * http page, where browsers block neither.
 */
export function ProxyExtensionStatus(): React.JSX.Element | undefined {
  const { t } = useTranslation("extensionsSettings");
  const { t: tSettings } = useTranslation("appSettings");
  const { origin, protocol } = window.location;
  const state = useProxyExtensionState();
  const urls = useStore(relayedUrls);

  if (protocol !== "https:") {
    return undefined;
  }

  const shown: Shown = !PROXY_ORIGINS.has(origin)
    ? "elsewhere"
    : state === "notFound" && !canInstallProxyExtension()
      ? "unavailable"
      : (state ?? "checking");
  const site = [...PROXY_ORIGINS][0]!;

  const help = () => {
    switch (shown) {
      case "checking":
        return undefined;
      case "working": {
        const hosts = [...new Set(urls.map((url) => new URL(url).host))];
        return hosts.length > 0 ? t("proxyInUse", { hosts: hosts.join(", ") }) : undefined;
      }
      case "elsewhere":
        return (
          <Trans
            t={t}
            i18nKey="proxyElsewhereHelp"
            components={{
              site: (
                <Link href={site} target="_blank" rel="noreferrer">
                  {new URL(site).host}
                </Link>
              ),
            }}
          />
        );
      case "duplicate":
      case "needsReload":
      case "notResponding":
      case "notFound":
      case "unavailable":
        return t(`${TITLES[shown]}Help`);
    }
  };
  const helpText = help();
  const needsReload = ["duplicate", "needsReload", "notResponding", "notFound"].includes(shown);

  return (
    <Stack gap={1} paddingX={2} paddingBottom={2} data-testid="proxy-extension-status">
      <Typography component="div" variant="overline" color="textSecondary">
        {tSettings("browserExtension")}
      </Typography>
      <Typography variant="body2" color="textSecondary">
        {t("proxyPurpose")}
      </Typography>
      <div role="status">
        <Stack direction="row" alignItems="center" gap={1}>
          <StatusIcon shown={shown} />
          <Typography variant="body2" className={classes.status}>
            {t(TITLES[shown])}
          </Typography>
        </Stack>
        {helpText != undefined && (
          <Typography variant="body2" color="textSecondary" className={classes.help}>
            {helpText}
          </Typography>
        )}
      </div>
      {needsReload && (
        <Stack direction="row" gap={1} flexWrap="wrap">
          {shown === "notFound" && (
            <Button
              variant="outlined"
              startIcon={<OpenInNewIcon style={{ fontSize: iconSize.base }} />}
              href={PROXY_EXTENSION_URL}
              target="_blank"
              rel="noreferrer"
            >
              {t("proxyInstall")}
            </Button>
          )}
          <Button
            variant="outlined"
            startIcon={<SyncIcon style={{ fontSize: iconSize.base }} />}
            onClick={() => {
              window.location.reload();
            }}
          >
            {t("proxyReload")}
          </Button>
        </Stack>
      )}
    </Stack>
  );
}
