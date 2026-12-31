// SPDX-License-Identifier: MPL-2.0

import { useCallback, useContext, useEffect, useRef } from "react";

import { Immutable, SettingsTree, SettingsTreeAction, SettingsTreeField } from "@digitalis/suite";
import { useMessagePipelineGetter } from "@digitalis/suite-base/components/MessagePipeline";
import { getTopicToSchemaNameMap } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { useCurrentLayoutActions } from "@digitalis/suite-base/context/CurrentLayoutContext";
import {
  ExtensionCatalogContext,
  getExtensionPanelSettings,
} from "@digitalis/suite-base/context/ExtensionCatalogContext";
import {
  PanelStateStore,
  usePanelStateStore,
} from "@digitalis/suite-base/context/PanelStateContext";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";
import { getPanelTypeFromId } from "@digitalis/suite-base/util/layout";

import { SettingExpression, pathKey } from "./config";
import { evaluateExpression, hasFieldValue } from "./expression";
import { isLinkable } from "./linkable";

/**
 * Panels may round a value, so don't try forever. Some also keep only the last of several values
 * set at once, so there is one more attempt for each linked setting.
 */
const MAX_ATTEMPTS = 3;

/** The field at `path`, or undefined while the panel doesn't show it (e.g. its topic is missing). */
function fieldAt(
  nodes: Immutable<SettingsTree["nodes"]>,
  path: readonly string[],
): Immutable<SettingsTreeField> | undefined {
  let node = nodes[path[0] ?? ""];
  for (const key of path.slice(1, -1)) {
    node = node?.children?.[key];
  }
  return path.length > 1 ? node?.fields?.[path.at(-1)!] : undefined;
}

type Attempt = { expression: string; value: number | string; count: number };

/**
 * Keeps the settings of a panel that are linked to variables at the value of their expression. It
 * changes them the way the settings sidebar does, so every panel can have linked settings, and the
 * panel and its saved config only ever see plain values.
 */
export function ApplySettingExpressions({
  panelId,
  expressions,
  onApply,
}: {
  panelId: string;
  expressions: readonly SettingExpression[];
  /** Before the panel is given new values */
  onApply: () => void;
}): undefined {
  const tree = usePanelStateStore(
    useCallback((store: PanelStateStore) => store.settingsTrees[panelId], [panelId]),
  );
  const { globalVariables } = useGlobalVariables();
  const attempts = useRef(new Map<string, Attempt>());

  const { getCurrentLayoutState } = useCurrentLayoutActions();
  const getMessagePipeline = useMessagePipelineGetter();
  const extensions = useContext(ExtensionCatalogContext);
  /** A setting that an extension adds to a topic, which is not in the panel's own tree */
  const extensionFieldAt = useCallback(
    (path: readonly string[]): Immutable<SettingsTreeField> | undefined => {
      const [section, topic, ...rest] = path;
      const bySchema =
        extensions && getExtensionPanelSettings(extensions.getState())[getPanelTypeFromId(panelId)];
      if (!bySchema || section !== "topics" || topic == undefined) {
        return undefined;
      }
      const schemaName = getTopicToSchemaNameMap(getMessagePipeline())[topic];
      const config = getCurrentLayoutState().selectedLayout?.data?.configById[panelId];
      const topics = config?.topics as Record<string, unknown> | undefined;
      const node = bySchema[schemaName ?? ""]?.settings(topics?.[topic]);
      return node && fieldAt({ [topic]: node }, [topic, ...rest]);
    },
    [extensions, getCurrentLayoutState, getMessagePipeline, panelId],
  );

  useEffect(() => {
    if (!tree) {
      return;
    }
    const linked = new Set(expressions.map(({ path }) => pathKey(path)));
    for (const key of attempts.current.keys()) {
      if (!linked.has(key)) {
        attempts.current.delete(key);
      }
    }
    for (const { path, expression } of expressions) {
      const field = fieldAt(tree.nodes, path) ?? extensionFieldAt(path);
      if (!isLinkable(field)) {
        continue;
      }
      const result = evaluateExpression(expression, field, globalVariables);
      if ("error" in result) {
        continue; // Keeps the last value; the settings show what is wrong
      }
      const { value } = result;
      const key = pathKey(path);
      const last = attempts.current.get(key);
      const isRetry = last?.value === value && last.expression === expression;
      const count = isRetry ? last.count : 0;
      if (hasFieldValue(field, value)) {
        // From here on the panel may change it itself, e.g. zooming changes a camera's distance
        attempts.current.set(key, { expression, value, count: Infinity });
      } else if (count < MAX_ATTEMPTS + expressions.length) {
        attempts.current.set(key, { expression, value, count: count + 1 });
        onApply();
        tree.actionHandler({
          action: "update",
          payload: { path, input: field.input, value },
        } as SettingsTreeAction);
      }
    }
  }, [expressions, extensionFieldAt, globalVariables, onApply, tree]);

  return undefined;
}
