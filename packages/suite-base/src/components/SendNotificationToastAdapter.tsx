// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useLayoutEffect, useState } from "react";

import NotificationModal from "@digitalis/suite-base/components/NotificationModal";
import { Link } from "@digitalis/suite-base/ui";
import { showToast, type ToastVariant } from "@digitalis/suite-base/ui/toast";
import {
  DetailsType,
  NotificationType,
  setNotificationHandler,
  unsetNotificationHandler,
  NotificationSeverity,
  NotificationMessage,
} from "@digitalis/suite-base/util/sendNotification";

const severityToToastAppearance = (severity: NotificationSeverity): ToastVariant => {
  switch (severity) {
    case "error":
      return "error";
    case "warn":
      return "warning";
    case "info":
      return "default";
    default:
      return "default";
  }
};

export default function SendNotificationToastAdapter(): React.JSX.Element {
  const [notificationDetails, setNotificationDetails] = useState<NotificationMessage | undefined>(
    undefined,
  );

  useLayoutEffect(() => {
    setNotificationHandler(
      (
        message: string,
        details: DetailsType,
        _type: NotificationType,
        severity: NotificationSeverity,
      ): void => {
        const reason =
          details instanceof Error ? details.message : typeof details === "string" ? details : "";
        showToast(
          <div>
            {message}{" "}
            <Link
              onClick={() => {
                setNotificationDetails({ message, details, severity });
              }}
              variant="inherit"
              color="inherit"
              underline="hover"
              style={{ fontStyle: "italic" }}
            >
              (see details)
            </Link>
          </div>,
          {
            variant: severityToToastAppearance(severity),
            persist: severity === "error",
            // The same problem can come back with every frame
            key: `${severity} ${message} ${reason}`,
          },
        );
      },
    );

    return () => {
      unsetNotificationHandler();
    };
  }, []);

  if (notificationDetails == undefined) {
    return <></>;
  }

  return (
    <NotificationModal
      notification={notificationDetails}
      onRequestClose={() => {
        setNotificationDetails(undefined);
      }}
    />
  );
}
