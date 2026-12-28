// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";

import { Immutable } from "@digitalis/suite";
import { Dialog } from "@digitalis/suite-base/components/BackClosable";
import { PlayerAlert } from "@digitalis/suite-base/players/types";
import { DialogContent, DialogTitle, IconButton } from "@digitalis/suite-base/ui";
import { CloseIcon } from "@digitalis/theme/src/icons";

import classes from "./WssErrorModal.module.css";

// Loaded on demand: it's only needed after the browser blocked a ws:// connection
const WsMixedContentHelp = lazy(
  async () => await import("@digitalis/suite-base/components/WsMixedContentHelp"),
);

/** Explains, once per page, how to connect when the browser blocks ws:// from this https page. */
export default function WssErrorModal(
  props: Readonly<Immutable<{ playerAlerts?: PlayerAlert[] }>>,
): React.JSX.Element {
  const { playerAlerts } = props;
  const { t } = useTranslation("wsMixedContent");
  const [dismissed, setDismissed] = useState(false);

  const guide = playerAlerts?.find((alert) => alert.guide?.type === "wsMixedContent")?.guide;
  if (dismissed || guide == undefined) {
    return <></>;
  }

  const close = () => {
    setDismissed(true);
  };
  return (
    <Dialog open onClose={close} maxWidth="sm">
      <DialogTitle className={classes.dialogTitle}>
        {t("dialogTitle")}
        <IconButton aria-label={t("close")} onClick={close} edge="end">
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent>
        <Suspense>
          <WsMixedContentHelp url={guide.url} />
        </Suspense>
      </DialogContent>
    </Dialog>
  );
}
