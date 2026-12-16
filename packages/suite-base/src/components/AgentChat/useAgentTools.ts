// SPDX-License-Identifier: MPL-2.0

import { useCallback, useContext, useMemo, useState } from "react";

import { useLatest } from "@digitalis/hooks";
import {
  MessagePipelineContext,
  useMessagePipelineGetter,
  useMessagePipelineSubscribe,
} from "@digitalis/suite-base/components/MessagePipeline";
import { useSettingsHighlight } from "@digitalis/suite-base/components/SettingsTreeEditor/settingsHighlight";
import {
  useCurrentLayoutActions,
  useSelectedPanels,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { useLayoutManager } from "@digitalis/suite-base/context/LayoutManagerContext";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { PanelStateContext } from "@digitalis/suite-base/context/PanelStateContext";
import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useUserScriptState } from "@digitalis/suite-base/context/UserScriptStateContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";
import { offerReopen } from "@digitalis/suite-base/util/reopenFiles";

import { useAgentStatus } from "./agentStatus";
import { createHealthTool } from "./healthTool";
import { createLayoutTools, trackLayoutChanges } from "./layoutTools";
import { createStartTools } from "./startTools";
import { createTfTools } from "./tfTool";
import { AgentTool, createAgentTools } from "./tools";

/**
 * The pipeline as it is now. Each data source gets a new pipeline store, and an answer keeps the
 * tools it started with, so they must not hold on to the store of the source open back then.
 */
export function useCurrentPipeline(): {
  getPipeline: () => MessagePipelineContext;
  subscribePipeline: (fn: (state: MessagePipelineContext) => void) => () => void;
} {
  const getterRef = useLatest(useMessagePipelineGetter());
  const subscribeRef = useLatest(useMessagePipelineSubscribe());
  const getPipeline = useCallback(() => getterRef.current(), [getterRef]);
  const subscribePipeline = useCallback(
    (fn: (state: MessagePipelineContext) => void) => subscribeRef.current(fn),
    [subscribeRef],
  );
  return useMemo(() => ({ getPipeline, subscribePipeline }), [getPipeline, subscribePipeline]);
}

/** Every tool the agent has, for the in-app chat and for browser agents (WebMCP). */
export function useAgentTools({ vision }: { vision: boolean }): AgentTool[] {
  const { getPipeline, subscribePipeline } = useCurrentPipeline();
  const layoutActions = useCurrentLayoutActions();
  const panelCatalog = usePanelCatalog();
  const layoutManager = useLayoutManager();
  const panelState = useContext(PanelStateContext);
  const { setSelectedPanelIds } = useSelectedPanels();
  const { openPanelSettings } = useWorkspaceActions();
  const scriptStates = useUserScriptState((store) => store.state.scriptStates);
  const scriptStatesRef = useLatest(scriptStates);
  const { recentSources, selectRecent, selectSource, getSelectionCount } = usePlayerSelection();
  const recentsRef = useLatest(recentSources);
  const { timeZone } = useAppTimeFormat();
  const timeZoneRef = useLatest(timeZone);
  // Per agent (the chat and browser agents each call this), and kept when the tools are remade.
  const [changes] = useState<LayoutData[]>(() => []);
  return useMemo(
    () =>
      trackLayoutChanges(
        [
          ...createStartTools({
            getPipeline,
            getRecents: () => recentsRef.current,
            selectRecent,
            selectSource,
            getSelectionCount,
            getTimeZone: () => timeZoneRef.current,
            setOpening: ({ opening }) => {
              useAgentStatus.setState({ opening });
            },
            offerReopen,
            setProgress: (toolProgress) => {
              useAgentStatus.setState({ toolProgress });
            },
          }),
          ...createAgentTools(getPipeline),
          createHealthTool(getPipeline),
          ...createTfTools(getPipeline, layoutActions),
          ...createLayoutTools({
            actions: layoutActions,
            panelCatalog,
            getPipeline,
            subscribePipeline,
            layoutManager,
            getScriptDiagnostics: (id) => scriptStatesRef.current[id]?.diagnostics,
            vision,
            getSettingsTree: (id) => panelState?.getState().settingsTrees[id],
            showSetting: (id, path) => {
              setSelectedPanelIds([id]);
              openPanelSettings();
              useSettingsHighlight.getState().show(id, path);
            },
            changes,
          }),
        ],
        layoutActions,
        changes,
      ),
    [
      changes,
      getPipeline,
      layoutActions,
      layoutManager,
      openPanelSettings,
      panelCatalog,
      panelState,
      recentsRef,
      scriptStatesRef,
      selectRecent,
      selectSource,
      getSelectionCount,
      setSelectedPanelIds,
      subscribePipeline,
      timeZoneRef,
      vision,
    ],
  );
}
