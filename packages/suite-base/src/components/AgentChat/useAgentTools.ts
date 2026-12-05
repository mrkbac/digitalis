// SPDX-License-Identifier: MPL-2.0

import { useContext, useMemo } from "react";

import { useLatest } from "@digitalis/hooks";
import {
  useMessagePipelineGetter,
  useMessagePipelineSubscribe,
} from "@digitalis/suite-base/components/MessagePipeline";
import { useSettingsHighlight } from "@digitalis/suite-base/components/SettingsTreeEditor/settingsHighlight";
import {
  useCurrentLayoutActions,
  useSelectedPanels,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useLayoutManager } from "@digitalis/suite-base/context/LayoutManagerContext";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { PanelStateContext } from "@digitalis/suite-base/context/PanelStateContext";
import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useUserScriptState } from "@digitalis/suite-base/context/UserScriptStateContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";

import { useAgentStatus } from "./agentStatus";
import { createHealthTool } from "./healthTool";
import { createLayoutTools } from "./layoutTools";
import { createStartTools } from "./startTools";
import { createTfTools } from "./tfTool";
import { AgentTool, createAgentTools } from "./tools";

/** Every tool the agent has, for the in-app chat and for browser agents (WebMCP). */
export function useAgentTools({ vision }: { vision: boolean }): AgentTool[] {
  const getPipeline = useMessagePipelineGetter();
  const subscribePipeline = useMessagePipelineSubscribe();
  const layoutActions = useCurrentLayoutActions();
  const panelCatalog = usePanelCatalog();
  const layoutManager = useLayoutManager();
  const panelState = useContext(PanelStateContext);
  const { setSelectedPanelIds } = useSelectedPanels();
  const { openPanelSettings } = useWorkspaceActions();
  const scriptStates = useUserScriptState((store) => store.state.scriptStates);
  const scriptStatesRef = useLatest(scriptStates);
  const { recentSources, selectRecent, selectSource } = usePlayerSelection();
  const recentsRef = useLatest(recentSources);
  const { timeZone } = useAppTimeFormat();
  const timeZoneRef = useLatest(timeZone);
  return useMemo(
    () => [
      ...createStartTools({
        getPipeline,
        subscribePipeline,
        getRecents: () => recentsRef.current,
        selectRecent,
        selectSource,
        getTimeZone: () => timeZoneRef.current,
        setOpening: ({ opening }) => {
          useAgentStatus.setState({ opening });
        },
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
      }),
    ],
    [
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
      setSelectedPanelIds,
      subscribePipeline,
      timeZoneRef,
      vision,
    ],
  );
}
