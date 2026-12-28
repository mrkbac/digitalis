// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";

import { Divider, Paper } from "@digitalis/suite-base/ui";

import classes from "./TopicStatsChip.module.css";

export function TopicStatsChip({
  topicName,
  selected,
}: {
  topicName: string;
  selected: boolean;
}): React.JSX.Element {
  return (
    <Paper variant="outlined" className={cx(classes.root, selected && classes.selected)}>
      <div className={classes.stat} data-topic={topicName} data-topic-stat="frequency">
        &ndash;
      </div>
      <Divider className={classes.divider} orientation="vertical" flexItem />
      <div className={classes.stat} data-topic={topicName} data-topic-stat="count">
        &ndash;
      </div>
    </Paper>
  );
}
