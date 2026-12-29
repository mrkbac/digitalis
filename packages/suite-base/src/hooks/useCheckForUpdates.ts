// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { checkForServiceWorkerUpdate } from "@digitalis/suite-base/hooks/useServiceWorkerUpdate";
import { showToast } from "@digitalis/suite-base/ui/toast";

/**
 * Checks for a new version now and tells the result. Undefined where updates don't come through a
 * service worker (the dev server).
 */
export function useCheckForUpdates(): (() => void) | undefined {
  const { t } = useTranslation("appBar");

  // Only production builds register a service worker (not the dev server). Check the
  // registration, not `controller`: a hard reload or the very first load runs uncontrolled.
  const [hasServiceWorker, setHasServiceWorker] = useState(false);
  useEffect(() => {
    (navigator.serviceWorker as ServiceWorkerContainer | undefined)
      ?.getRegistration()
      .then((registration) => {
        setHasServiceWorker(registration != undefined);
      })
      .catch(() => {});
  }, []);

  const checkForUpdates = useCallback(() => {
    checkForServiceWorkerUpdate(() => {
      showToast(t("updateDownloading"), { variant: "info", autoHideDuration: 3000 });
    })
      .then((found) => {
        showToast(t(found ? "updateReady" : "noUpdateAvailable"), {
          variant: found ? "info" : "success",
          // only feedback that the manual check ran; the app bar button is the real signal
          autoHideDuration: 3000,
        });
      })
      .catch((error: unknown) => {
        console.error(error);
        showToast(t("updateCheckFailed"), { variant: "error" });
      });
  }, [t]);

  return hasServiceWorker ? checkForUpdates : undefined;
}
