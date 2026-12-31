// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import React, { useState } from "react";
import { useTranslation } from "react-i18next";

import type { LayoutActions } from "@digitalis/suite";
import ExpandingToolbar, {
  ToolGroupFixedSizePane,
} from "@digitalis/suite-base/components/ExpandingToolbar";
import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import { Tab, Tabs, Typography } from "@digitalis/suite-base/ui";

import type { PickedRenderable } from "../Picker";
import { THREE_DEE_BUTTONS } from "../buttons";
import { Pose } from "../transforms";
import { DetailTable } from "./DetailTable";
import classes from "./Interactions.module.css";
import ObjectDetails from "./ObjectDetails";
import { PlacementDetails } from "./PlacementDetails";
import TopicLink from "./TopicLink";
import { InteractionData } from "./types";

export type SelectionObject = {
  object: {
    pose: Pose;
    interactionData?: InteractionData;
  };
  instanceIndex: number | undefined;
};

type Props = {
  addPanel: LayoutActions["addPanel"];
  inspecting: boolean;
  onShowTopicSettings?: (topic: string) => void;
  selectedObject?: SelectionObject;
  /** The scene object behind `selectedObject` */
  selectedRenderable?: PickedRenderable;
  /** Height the placement may take, for panels tall enough for more than the default */
  placementHeight?: number;
  onToggleInspecting: () => void;
  timezone: string | undefined;
  /** The panel's other floating controls, shown in the same toolbar below the inspect button. */
  toolbarItems?: React.ReactNode;
};

type SelectedObjectPaneProps = Pick<
  Props,
  "addPanel" | "onShowTopicSettings" | "selectedObject" | "timezone"
>;

// Memoized on its own: the toolbar around it re-renders with the overlay (e.g. on every hover move),
// the object details only when the selection changes.
const SelectedObjectPane = React.memo<SelectedObjectPaneProps>(function SelectedObjectPane({
  addPanel,
  onShowTopicSettings,
  selectedObject,
  timezone,
}) {
  const selectedInteractionData = selectedObject?.object.interactionData;
  const originalMessage = selectedInteractionData?.originalMessage;

  return (
    <ToolGroupFixedSizePane>
      {originalMessage ? (
        <>
          {selectedInteractionData.topic && (
            <TopicLink
              addPanel={addPanel}
              onShowTopicSettings={onShowTopicSettings}
              topic={selectedInteractionData.topic}
            />
          )}
          {selectedInteractionData.caption != undefined && (
            <Typography variant="caption" component="div" className={classes.caption}>
              {selectedInteractionData.caption}
            </Typography>
          )}
          {selectedInteractionData.instanceRows && (
            <div className={classes.values}>
              <DetailTable rows={selectedInteractionData.instanceRows} isExact />
            </div>
          )}
          <ObjectDetails
            selectedObject={originalMessage}
            interactionData={selectedInteractionData}
            timezone={timezone}
          />
        </>
      ) : (
        <Typography variant="body2" gutterBottom color="textDisabled">
          Click an object in the 3D view to select it.
        </Typography>
      )}
    </ToolGroupFixedSizePane>
  );
});

function InteractionsBaseComponent({
  addPanel,
  selectedObject,
  selectedRenderable,
  placementHeight,
  inspecting,
  onShowTopicSettings,
  onToggleInspecting,
  timezone,
  toolbarItems,
}: Props): React.JSX.Element {
  const title = usePanelButtonTitle(THREE_DEE_BUTTONS.inspect);
  const { t } = useTranslation("threeDee");
  const [tab, setTab] = useState<"message" | "placement">("message");
  const Icon = THREE_DEE_BUTTONS.inspect.icon;
  return (
    <ExpandingToolbar
      tooltip={title}
      icon={<Icon fontSize="small" />}
      toolbarItems={toolbarItems}
      title={
        <Tabs
          // A click leaves the focus where it was: tabs take the arrow keys, which step playback
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          className={classes.tabs}
          value={tab}
          onChange={(_event, value: typeof tab) => {
            setTab(value);
          }}
        >
          <Tab value="message" label={t("placementMessageTab")} />
          <Tab value="placement" label={t("placementTab")} />
        </Tabs>
      }
      expanded={inspecting}
      onToggle={onToggleInspecting}
    >
      {tab === "message" ? (
        <SelectedObjectPane
          addPanel={addPanel}
          onShowTopicSettings={onShowTopicSettings}
          selectedObject={selectedObject}
          timezone={timezone}
        />
      ) : (
        <ToolGroupFixedSizePane maxHeight={placementHeight}>
          <PlacementDetails selection={selectedRenderable} timezone={timezone} />
        </ToolGroupFixedSizePane>
      )}
    </ExpandingToolbar>
  );
}

export default function Interactions(props: Props): React.JSX.Element {
  return <InteractionsBaseComponent {...props} />;
}
