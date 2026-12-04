// SPDX-License-Identifier: MPL-2.0

import { useEffect, useMemo, useRef } from "react";

import { useMessagePipelineGetter } from "@lichtblick/suite-base/components/MessagePipeline";
import { useCurrentLayoutActions } from "@lichtblick/suite-base/context/CurrentLayoutContext";
import { usePanelCatalog } from "@lichtblick/suite-base/context/PanelCatalogContext";
import { useUserScriptState } from "@lichtblick/suite-base/context/UserScriptStateContext";

import { createHealthTool } from "./healthTool";
import { createLayoutTools } from "./layoutTools";
import { AgentTool, createAgentTools } from "./tools";

/** Every tool the agent has, for the in-app chat and for browser agents (WebMCP). */
export function useAgentTools({ vision }: { vision: boolean }): AgentTool[] {
  const getPipeline = useMessagePipelineGetter();
  const layoutActions = useCurrentLayoutActions();
  const panelCatalog = usePanelCatalog();
  const scriptStates = useUserScriptState((store) => store.state.scriptStates);
  const scriptStatesRef = useRef(scriptStates);
  useEffect(() => {
    scriptStatesRef.current = scriptStates;
  }, [scriptStates]);
  return useMemo(
    () => [
      ...createAgentTools(getPipeline),
      createHealthTool(getPipeline),
      ...createLayoutTools({
        actions: layoutActions,
        panelCatalog,
        getPipeline,
        getScriptDiagnostics: (id) => scriptStatesRef.current[id]?.diagnostics,
        vision,
      }),
    ],
    [getPipeline, layoutActions, panelCatalog, vision],
  );
}
