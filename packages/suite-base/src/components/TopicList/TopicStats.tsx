// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { useTranslation } from "react-i18next";

import classes from "./TopicStats.module.css";

/** The topic's rate and message count, filled in by `DirectTopicStatsUpdater` */
export function TopicStats({
  topicName,
  isOneLine,
}: {
  topicName: string;
  isOneLine: boolean;
}): React.JSX.Element {
  const { t } = useTranslation("topicList");
  return (
    <div className={cx(classes.root, isOneLine && classes.oneLine)}>
      <div className={classes.stat} data-topic={topicName} data-topic-stat="frequency">
        &ndash;
      </div>
      <div
        className={classes.stat}
        data-topic={topicName}
        data-topic-stat="count"
        title={t("messageCount")}
      >
        &ndash;
      </div>
    </div>
  );
}
