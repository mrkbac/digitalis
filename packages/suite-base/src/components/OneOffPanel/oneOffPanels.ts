// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { createContext } from "react";
import { create } from "zustand";

import { renameVariableInConfig } from "@digitalis/suite-base/components/SettingExpressions/config";
import { ICurrentLayout, LayoutState } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { SaveConfigsPayload } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import { PanelConfig } from "@digitalis/suite-base/types/panels";

/**
 * A panel opened from the app bar for a quick look or action, without adding it to the layout.
 * Its config lives here for the session (keyed by panel type), never in the layout or its history.
 * A second panel of a type can be shown elsewhere under a key such as `Plot!peek`.
 */
type OneOffPanels = {
  open?: { type: string; anchorEl?: HTMLElement };
  configs: Record<string, PanelConfig>;
};

/** Set for a panel shown one-off: its toolbar offers pin and close instead of layout actions. */
export const OneOffPanelContext = createContext<
  | {
      pin: () => void;
      close: () => void;
      /** Too small for a settings sidebar, and gone when the pointer leaves: pin it to set it up */
      isPeek: boolean;
      /** The topic peeked at, for a panel that shows more than that topic */
      peekTopic?: string;
    }
  | undefined
>(undefined);

export const useOneOffPanels = create<OneOffPanels>()(() => ({ configs: {} }));

export function openOneOffPanel(type: string, anchorEl?: HTMLElement): void {
  useOneOffPanels.setState({ open: { type, anchorEl } });
}

export function closeOneOffPanel(): void {
  useOneOffPanels.setState({ open: undefined });
}

const ONE_OFF_SUFFIX = "!one-off";

/** One id per type, so a reopened one-off panel finds its config and per-panel state again. */
export function oneOffPanelId(type: string): string {
  return `${type}${ONE_OFF_SUFFIX}`;
}

export function isOneOffPanelId(id: string): boolean {
  return id.endsWith(ONE_OFF_SUFFIX);
}

/** Same merge as the layout reducer's SAVE_PANEL_CONFIGS, keeping the object when nothing changed. */
function saveConfigs(type: string, configs: SaveConfigsPayload["configs"]) {
  const old = useOneOffPanels.getState().configs[type];
  const next = configs.reduce<PanelConfig | undefined>(
    (prev, { config, defaultConfig = {}, override = false }) =>
      override ? config : { ...defaultConfig, ...prev, ...config },
    old,
  );
  if (next && !_.isEqual(next, old)) {
    useOneOffPanels.setState((state) => ({ configs: { ...state.configs, [type]: next } }));
  }
}

/** Their configs are not in the layout, so its own renaming doesn't reach them. */
export function renameVariableInOneOffPanels(
  names: { from: string; to: string },
  variables: GlobalVariables,
): void {
  useOneOffPanels.setState(({ configs }) => ({
    configs: _.mapValues(configs, (config) => renameVariableInConfig(config, names, variables)),
  }));
}

/**
 * The current layout as a one-off panel sees it: its own config shows up in `configById` and is
 * saved to the session store. Everything else (scripts, variables, other panels) is the real layout.
 */
export function oneOffLayout(
  base: ICurrentLayout,
  type: string,
  onClose: () => void,
): ICurrentLayout {
  const panelId = oneOffPanelId(type);
  let cache: { base: LayoutState; config?: PanelConfig; state: LayoutState } | undefined;
  const getState = (): LayoutState => {
    const baseState = base.actions.getCurrentLayoutState();
    const config = useOneOffPanels.getState().configs[type];
    if (cache?.base !== baseState || cache.config !== config) {
      const selected = baseState.selectedLayout;
      const data = selected?.data;
      cache = {
        base: baseState,
        config,
        state:
          selected && data && config
            ? {
                ...baseState,
                selectedLayout: {
                  ...selected,
                  data: { ...data, configById: { ...data.configById, [panelId]: config } },
                },
              }
            : baseState,
      };
    }
    return cache.state;
  };

  const listeners = new Map<(state: LayoutState) => void, () => void>();
  return {
    ...base,
    addLayoutStateListener: (listener) => {
      const notify = () => {
        listener(getState());
      };
      base.addLayoutStateListener(notify);
      const unsubscribe = useOneOffPanels.subscribe((state, prev) => {
        if (state.configs[type] !== prev.configs[type]) {
          notify();
        }
      });
      listeners.set(listener, () => {
        base.removeLayoutStateListener(notify);
        unsubscribe();
      });
    },
    removeLayoutStateListener: (listener) => {
      listeners.get(listener)?.();
      listeners.delete(listener);
    },
    actions: {
      ...base.actions,
      getCurrentLayoutState: getState,
      savePanelConfigs: (payload) => {
        const [own, rest] = _.partition(payload.configs, ({ id }) => id === panelId);
        if (own.length > 0) {
          saveConfigs(type, own);
        }
        if (rest.length > 0 || payload.globalVariables != undefined) {
          base.actions.savePanelConfigs({ ...payload, configs: rest });
        }
      },
      // swapPanel, splitPanel, groupPanels and addPanel's targetPanelId are not intercepted: a
      // one-off panel's toolbar has no layout menu or drag grip, so it never asks for them.
      closePanel: (payload) => {
        if (payload.id === panelId) {
          onClose();
        } else {
          base.actions.closePanel(payload);
        }
      },
    },
  };
}
