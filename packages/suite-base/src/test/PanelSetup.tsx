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

import { TFunction } from "i18next";
import { ComponentProps, useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { MessageEvent, ParameterValue, RegisterMessageConverterArgs, Time } from "@digitalis/suite";
import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import { useCurrentLayoutActions } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { PanelsActions } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import PanelCatalogContext, {
  PanelCatalog,
} from "@digitalis/suite-base/context/PanelCatalogContext";
import { PanelStateStore } from "@digitalis/suite-base/context/PanelStateContext";
import { UserScriptStateProvider } from "@digitalis/suite-base/context/UserScriptStateContext";
import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import * as panels from "@digitalis/suite-base/panels";
import {
  AdvertiseOptions,
  PlayerPresence,
  PlayerStateActiveData,
  Progress,
  PublishPayload,
  Topic,
} from "@digitalis/suite-base/players/types";
import AlertsContextProvider from "@digitalis/suite-base/providers/AlertsContextProvider";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import ExtensionCatalogProvider from "@digitalis/suite-base/providers/ExtensionCatalogProvider/ExtensionCatalogProvider";
import { PanelStateContextProvider } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import TimelineInteractionStateProvider from "@digitalis/suite-base/providers/TimelineInteractionStateProvider";
import WorkspaceContextProvider from "@digitalis/suite-base/providers/WorkspaceContextProvider";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";
import { LayoutNode } from "@digitalis/suite-base/types/layouts";
import { SavedProps } from "@digitalis/suite-base/types/panels";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";
import { useTheme } from "@digitalis/theme";

function noop() {}

type Frame = {
  [topic: string]: MessageEvent[];
};

export type Fixture = {
  frame?: Frame;
  topics?: Topic[];
  capabilities?: string[];
  presence?: PlayerPresence;
  /** Do not include `messages` in player `activeData`.
   * Use `frame` instead, as it will populate player `activeData` automatically as necessary.
   */
  activeData?: Omit<Partial<PlayerStateActiveData>, "messages">;
  progress?: Progress;
  datatypes?: RosDatatypes;
  globalVariables?: GlobalVariables;
  layout?: LayoutNode;
  savedProps?: SavedProps;
  publish?: (request: PublishPayload) => void;
  setPublishers?: (publisherId: string, advertisements: AdvertiseOptions[]) => void;
  setSubscriptions?: ComponentProps<typeof MockMessagePipelineProvider>["setSubscriptions"];
  setParameter?: (key: string, value: ParameterValue) => void;
  pausePlayback?: () => void;
  seekPlayback?: (time: Time) => void;
  callService?: (service: string, request: unknown) => Promise<unknown>;
  messageConverters?: readonly RegisterMessageConverterArgs<unknown>[];
  panelState?: Partial<PanelStateStore>;
};

type UnconnectedProps = {
  children: React.ReactNode;
  fixture?: Fixture;
  panelCatalog?: PanelCatalog;
  pauseFrame?: ComponentProps<typeof MockMessagePipelineProvider>["pauseFrame"];
  style?: React.CSSProperties;
};

function makeMockPanelCatalog(t: TFunction<"panels">): PanelCatalog {
  const allPanels = [...panels.getBuiltin(t)];

  const visiblePanels = [...panels.getBuiltin(t)];

  return {
    getPanels() {
      return visiblePanels;
    },
    getPanelByType(type: string) {
      return allPanels.find((panel) => panel.type === type);
    },
  };
}

const fetchAsset: ComponentProps<typeof MockMessagePipelineProvider>["fetchAsset"] = async (
  uri,
  options,
) => {
  const response = await fetch(uri, options);
  return {
    uri,
    data: new Uint8Array(await response.arrayBuffer()),
    mediaType: response.headers.get("content-type") ?? undefined,
  };
};

function UnconnectedPanelSetup(props: UnconnectedProps): React.JSX.Element | null {
  const { t } = useTranslation("panels");
  const mockPanelCatalog = useMemo(
    () => props.panelCatalog ?? makeMockPanelCatalog(t),
    [props.panelCatalog, t],
  );
  const [mockAppConfiguration] = useState(() => makeMockAppConfiguration());

  const actions = useCurrentLayoutActions();

  const [initialized, setInitialized] = useState(false);
  useLayoutEffect(() => {
    if (initialized) {
      return;
    }
    const { globalVariables, layout, savedProps } = props.fixture ?? {};
    if (globalVariables) {
      actions.overwriteGlobalVariables(globalVariables);
    }
    if (layout != undefined) {
      actions.changePanelLayout({ layout });
    }
    if (savedProps) {
      actions.savePanelConfigs({
        configs: Object.entries(savedProps).map(([id, config]) => ({ id, config })),
      });
    }
    setInitialized(true);
  }, [initialized, props.fixture, actions]);

  const {
    frame = {},
    topics = [],
    datatypes,
    capabilities,
    presence,
    activeData,
    progress,
    publish,
    setPublishers,
    setSubscriptions,
    setParameter,
    callService,
  } = props.fixture ?? {};
  let dTypes = datatypes;
  if (!dTypes) {
    const dummyDatatypes: RosDatatypes = new Map();
    for (const { schemaName } of topics) {
      if (schemaName != undefined) {
        dummyDatatypes.set(schemaName, { definitions: [] });
      }
    }
    dTypes = dummyDatatypes;
  }
  // Memoized: a new array would make the mock player deliver the same messages again.
  const allData = useMemo(() => Object.values(frame).flat(), [frame]);

  const inner = (
    <div style={{ width: "100%", height: "100%", display: "flex", ...props.style }}>
      <MockMessagePipelineProvider
        capabilities={capabilities}
        presence={presence}
        topics={topics}
        datatypes={dTypes}
        messages={allData}
        pauseFrame={props.pauseFrame}
        activeData={activeData}
        progress={progress}
        publish={publish}
        startPlayback={noop}
        pausePlayback={props.fixture?.pausePlayback ?? noop}
        seekPlayback={props.fixture?.seekPlayback ?? noop}
        setPublishers={setPublishers}
        setSubscriptions={setSubscriptions}
        setParameter={setParameter}
        fetchAsset={fetchAsset}
        callService={callService}
      >
        <PanelCatalogContext.Provider value={mockPanelCatalog}>
          <AppConfigurationContext.Provider value={mockAppConfiguration}>
            {props.children}
          </AppConfigurationContext.Provider>
        </PanelCatalogContext.Provider>
      </MockMessagePipelineProvider>
    </div>
  );

  // Wait to render children until we've initialized state as requested in the fixture
  if (!initialized) {
    return null;
  }

  return inner;
}

type Props = UnconnectedProps & {
  onLayoutAction?: (action: PanelsActions) => void;
};

export default function PanelSetup(props: Props): React.JSX.Element {
  const theme = useTheme();
  return (
    <WorkspaceContextProvider disablePersistence>
      <UserScriptStateProvider>
        <TimelineInteractionStateProvider>
          <MockCurrentLayoutProvider onAction={props.onLayoutAction}>
            <PanelStateContextProvider initialState={props.fixture?.panelState}>
              <AlertsContextProvider>
                <ExtensionCatalogProvider
                  loaders={[]}
                  mockMessageConverters={props.fixture?.messageConverters}
                >
                  <ThemeProvider isDark={theme.palette.mode === "dark"}>
                    <UnconnectedPanelSetup {...props} />
                  </ThemeProvider>
                </ExtensionCatalogProvider>
              </AlertsContextProvider>
            </PanelStateContextProvider>
          </MockCurrentLayoutProvider>
        </TimelineInteractionStateProvider>
      </UserScriptStateProvider>
    </WorkspaceContextProvider>
  );
}
