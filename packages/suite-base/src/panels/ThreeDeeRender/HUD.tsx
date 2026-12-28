// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as React from "react";

import EmptyState from "@digitalis/suite-base/components/EmptyState";
import type { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";
import { Chip } from "@digitalis/suite-base/ui";

import classes from "./HUD.module.css";
import { HUDItem } from "./HUDItemManager";
import { useRendererProperty } from "./RendererContext";

type HUDProps = {
  renderer?: Renderer;
};

export function HUD(props: HUDProps): React.ReactElement {
  const hudItems: HUDItem[] = useRendererProperty(
    "hudItems",
    "hudItemsChanged",
    () => [],
    props.renderer,
  );

  const [emptyStates, notices, attributions] = React.useMemo(() => {
    const groups = Object.groupBy(hudItems, (i) => i.displayType);
    return [groups.empty ?? [], groups.notice ?? [], groups.attribution ?? []];
  }, [hudItems]);

  const attribution = attributions.map((item) => item.getMessage()).join(" · ");

  if (hudItems.length === 0) {
    return <></>;
  }

  const highPriorityEmptyState = emptyStates.at(-1);
  if (highPriorityEmptyState) {
    return <EmptyState className={classes.empty}>{highPriorityEmptyState.getMessage()}</EmptyState>;
  }

  return (
    <>
      {notices.length > 0 && (
        <div className={classes.root}>
          {notices.map((item, index) => (
            <Chip className={classes.chip} size="small" key={index} label={item.getMessage()} />
          ))}
        </div>
      )}
      {/* Hides itself after ATTRIBUTION_AUTO_HIDE_MS; the key shows it again whenever the text
          changes (e.g. another map layer is added). */}
      {attribution !== "" && (
        <div key={attribution} className={classes.attribution}>
          {attribution}
        </div>
      )}
    </>
  );
}
