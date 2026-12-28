// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useEffect, useState } from "react";

import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { selectPlayerName } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { APP_CONFIG } from "@digitalis/suite-base/constants/config";

/**
 * DocumentTitleAdapter sets the document title based on the currently selected player.
 * Without one the page keeps its own title, which search engines show.
 */
export default function DocumentTitleAdapter(): React.JSX.Element {
  const playerName = useMessagePipeline(selectPlayerName);
  const [pageTitle] = useState(() => window.document.title);

  useEffect(() => {
    if (!playerName) {
      window.document.title = pageTitle;
      return;
    }
    window.document.title = navigator.userAgent.includes("Mac")
      ? playerName
      : `${playerName} – ${APP_CONFIG.productName}`;
  }, [pageTitle, playerName]);

  return <></>;
}
