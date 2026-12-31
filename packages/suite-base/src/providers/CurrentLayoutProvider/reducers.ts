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

import * as _ from "lodash-es";

import { VariableValue } from "@digitalis/suite";
import {
  SETTING_EXPRESSIONS_CONFIG_KEY,
  followListChanges,
  settingExpressions,
} from "@digitalis/suite-base/components/SettingExpressions/config";
import { renameInExpression } from "@digitalis/suite-base/components/SettingExpressions/variableNames";
import {
  AddPanelPayload,
  ChangePanelLayoutPayload,
  ConfigsPayload,
  LayoutData,
  MovePanelPayload,
  PanelsActions,
  RenameGlobalVariablePayload,
  SaveConfigsPayload,
  SaveFullConfigPayload,
  SplitPanelPayload,
  SwapPanelPayload,
} from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { PanelConfig, PlaybackConfig } from "@digitalis/suite-base/types/panels";
import { getPanelIdForType, getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import {
  getPanelIds,
  insertPanel,
  movePanelInOrder,
  replacePanel,
} from "@digitalis/suite-base/util/layoutTree";
import {
  collapseLeftTabPanels,
  findActiveTabTree,
  findLayoutTree,
  getActiveTabIndex,
  getAllPanelIds,
  getLeafPanelIds,
  getLayoutTree,
  getTabs,
  isContainerPanel,
  isTabPanel,
  mapLayoutTrees,
  normalizeTabs,
  removePanelsFromTrees,
  setLayoutTree,
  showPanel,
  TreeLocation,
} from "@digitalis/suite-base/util/tabLayout";

export const defaultPlaybackConfig: PlaybackConfig = {
  speed: 1.0,
};

/**
 * Drop the configs of panels that left the layout (including the panels inside tabs), so they
 * don't hang around forever. Keeps the same object when nothing is dropped (moving panels or
 * switching tabs), so config consumers don't re-render.
 */
function trimConfigs(state: LayoutData): LayoutData {
  const panelIds = new Set(getAllPanelIds(state));
  const keepAll = Object.keys(state.configById).every((id) => panelIds.has(id));
  return keepAll ? state : { ...state, configById: _.pick(state.configById, [...panelIds]) };
}

/** Bring tabs into shape (stacked panels become a Tab panel), then drop orphaned configs. */
function finish(state: LayoutData): LayoutData {
  return trimConfigs(normalizeTabs(state));
}

function changePanelLayout(
  state: LayoutData,
  { layout, trimConfigById = true, tab }: ChangePanelLayoutPayload,
): LayoutData {
  const location =
    tab == undefined
      ? { ancestors: [] }
      : { tabPanelId: tab.panelId, tabIndex: tab.index, ancestors: [] };
  const changed = setLayoutTree(state, location, layout);
  return trimConfigById ? finish(changed) : normalizeTabs(changed);
}

function setGlobalVariables(state: LayoutData, payload: Record<string, VariableValue>): LayoutData {
  const globalVariables = { ...state.globalVariables, ...payload };
  Object.keys(globalVariables).forEach((key) => {
    if (globalVariables[key] == undefined) {
      delete globalVariables[key];
    }
  });
  return { ...state, globalVariables };
}

function renameGlobalVariable(
  state: LayoutData,
  { from, to }: RenameGlobalVariablePayload,
): LayoutData {
  const variables = state.globalVariables;
  if (!Object.hasOwn(variables, from) || Object.hasOwn(variables, to)) {
    return state;
  }
  return {
    ...state,
    globalVariables: _.mapKeys(variables, (_value, key) => (key === from ? to : key)),
    configById: _.mapValues(state.configById, (config) => {
      const expressions = settingExpressions(config);
      const renamed = expressions.map((item) => ({
        ...item,
        expression: renameInExpression(item.expression, { from, to }, variables),
      }));
      return _.isEqual(renamed, expressions)
        ? config
        : { ...config, [SETTING_EXPRESSIONS_CONFIG_KEY]: renamed };
    }),
  };
}

function savePanelConfigs(state: LayoutData, payload: SaveConfigsPayload): LayoutData {
  const { configs } = payload;
  const prevConfigById = state.configById;

  // create a configById object with new configs merged on top of previous configs
  //
  // Note: If no configs are changed, the return value of newConfigById is the same as the state input
  //       This keeps the state object unchagned if the configs values did not change.
  const newConfigById = configs.reduce(
    (currentSavedProps, { id, config, defaultConfig = {}, override = false }) => {
      if (override) {
        return { ...currentSavedProps, [id]: config };
      }

      const oldConfig = currentSavedProps[id];
      const merged = {
        // merge the partial new config with the default config and the old config
        // any entries in the new config can override default config and previous config entries
        ...defaultConfig,
        ...currentSavedProps[id],
        ...config,
      };
      const newConfig =
        // Links that changed themselves already name the right rows
        oldConfig == undefined ||
        merged[SETTING_EXPRESSIONS_CONFIG_KEY] !== oldConfig[SETTING_EXPRESSIONS_CONFIG_KEY]
          ? merged
          : followListChanges(oldConfig, merged);

      // if the new config is unchanged, return currentSavedProps to keep same object
      // keeping the same object around is useful for upstream consumers of state which look at changes
      // in object reference to mean the object changed
      if (_.isEqual(oldConfig, newConfig)) {
        return currentSavedProps;
      }

      return { ...currentSavedProps, [id]: newConfig };
    },
    state.configById,
  );
  // if none of the configs changed, then we keep the same state object
  if (prevConfigById === newConfigById) {
    return state;
  }
  return { ...state, configById: newConfigById };
}

function saveFullPanelConfig(state: LayoutData, payload: SaveFullConfigPayload): LayoutData {
  const { panelType, perPanelFunc } = payload;
  const newProps = { ...state.configById };
  const fullConfig = state.configById;
  for (const [panelId, panelConfig] of Object.entries(fullConfig)) {
    if (getPanelTypeFromId(panelId) === panelType) {
      newProps[panelId] = followListChanges(panelConfig, perPanelFunc(panelConfig));
    }
  }

  return { ...state, configById: newProps };
}

/**
 * The config of a copy of panel `id`. A copied Tab panel gets copies of the panels in its tabs,
 * with new ids and their configs added to `configs`, so the copies don't share panels.
 */
function copyPanelConfig(
  configById: LayoutData["configById"],
  id: string,
  config: PanelConfig,
  configs: ConfigsPayload[],
  copying: readonly string[] = [],
): PanelConfig {
  if (!isContainerPanel(id) || copying.includes(id)) {
    return config;
  }
  const tabs = getTabs(config).map((tab) => {
    let layout = tab.layout;
    for (const childId of getPanelIds(tab.layout)) {
      const childCopyId = getPanelIdForType(getPanelTypeFromId(childId));
      const childConfig = copyPanelConfig(configById, childId, configById[childId] ?? {}, configs, [
        ...copying,
        id,
      ]);
      configs.push({ id: childCopyId, config: childConfig });
      layout = replacePanel(layout, childId, childCopyId);
    }
    return layout == undefined ? tab : { ...tab, layout };
  });
  return { ...config, tabs };
}

const splitPanel = (
  panelsState: LayoutData,
  { id, direction, config }: SplitPanelPayload,
): LayoutData => {
  const newId = getPanelIdForType(getPanelTypeFromId(id));
  const childConfigs: ConfigsPayload[] = [];
  const newConfig = copyPanelConfig(panelsState.configById, id, config, childConfigs);
  const withConfig = savePanelConfigs(panelsState, {
    configs: [...childConfigs, { id: newId, config: newConfig }],
  });
  return addPanel(withConfig, {
    id: newId,
    position: direction === "row" ? "right" : "bottom",
    targetPanelId: id,
  });
};

const swapPanel = (
  panelsState: LayoutData,
  { originalId, type, config, newId = getPanelIdForType(type) }: SwapPanelPayload,
): LayoutData => {
  const withConfig = savePanelConfigs(panelsState, { configs: [{ id: newId, config }] });
  return finish(mapLayoutTrees(withConfig, (tree) => replacePanel(tree, originalId, newId)));
};

/** The tree of tab `tabIndex` (by default the shown one) of `tabId`, also one past the last. */
function tabLocation(
  data: LayoutData,
  tabId: string,
  tabIndex: number | undefined,
): TreeLocation | undefined {
  const shown = tabIndex == undefined ? findActiveTabTree(data, tabId)?.location : undefined;
  if (shown) {
    return shown;
  }
  // No tab given and none shown (a Tab panel without tabs): the panel goes into a new first tab.
  const outer = findLayoutTree(data, tabId)?.location.ancestors;
  return outer == undefined
    ? undefined
    : { tabPanelId: tabId, tabIndex: tabIndex ?? 0, ancestors: [...outer, tabId] };
}

/**
 * Put panel `id` into the layout, or move it there when it already is in the layout (also from
 * the root into a tab and back). The target is the tree holding `targetPanelId`, else the shown
 * tab of `tabId`, else the root.
 */
function addPanel(
  panelsState: LayoutData,
  {
    id,
    config,
    position = "left",
    targetPanelId: requestedTarget,
    tabId,
    tabIndex,
  }: AddPanelPayload,
): LayoutData {
  const withConfig = config
    ? savePanelConfigs(panelsState, { configs: [{ id, config }] })
    : panelsState;
  // A panel dropped onto itself stays where it is.
  if (requestedTarget === id) {
    return panelsState;
  }
  let targetPanelId = requestedTarget;
  let target = targetPanelId != undefined ? findLayoutTree(withConfig, targetPanelId) : undefined;
  // Stacking onto a panel that fills a whole tab adds a tab to that Tab panel instead of nesting
  // another Tab panel in the tab.
  while (
    position === "center" &&
    target?.location.tabPanelId != undefined &&
    isTabPanel(target.location.tabPanelId) &&
    _.isEqual(target.tree, { panels: [targetPanelId] })
  ) {
    targetPanelId = target.location.tabPanelId;
    target = findLayoutTree(withConfig, targetPanelId);
  }
  let location: TreeLocation = target?.location ??
    (tabId != undefined ? tabLocation(withConfig, tabId, tabIndex) : undefined) ?? {
      ancestors: [],
    };
  // A Tab panel can't go into one of its own tabs.
  if (location.ancestors.includes(id) || location.tabPanelId === id) {
    return panelsState;
  }
  const source = findLayoutTree(withConfig, id)?.location;
  const removed = removePanelsFromTrees(withConfig, [id]);
  // Taking the panel out drops its tab when it empties, which shifts the later tabs down by one.
  if (
    location.tabPanelId != undefined &&
    source?.tabPanelId === location.tabPanelId &&
    source.tabIndex < location.tabIndex &&
    getTabs(removed.configById[location.tabPanelId]).length <
      getTabs(withConfig.configById[location.tabPanelId]).length
  ) {
    location = { ...location, tabIndex: location.tabIndex - 1 };
  }
  const tree = insertPanel(
    getLayoutTree(removed, location),
    id,
    position,
    target != undefined ? targetPanelId : undefined,
    // A monitor window's group is hidden once its window opens; dockview would hand a share of
    // the layout back to the last sibling only, so it takes none in the first place.
    withConfig.configById[id]?.isWindow === true ? 0 : undefined,
  );
  return finish(setLayoutTree(removed, location, tree));
}

/**
 * Move panel `id` to the place `targetId` has in the order of `getLeafPanelIds`, where a Tab or
 * Stack panel can't be seen. Only `id` changes tabs, the panels in between stay in theirs.
 */
function movePanel(state: LayoutData, { id, targetId }: MovePanelPayload): LayoutData {
  const source = findLayoutTree(state, id);
  const target = findLayoutTree(state, targetId);
  if (!source || !target || id === targetId) {
    return state;
  }
  const from = source.location;
  const to = target.location;
  if (from.tabPanelId === to.tabPanelId) {
    if (
      from.tabPanelId == undefined ||
      to.tabPanelId == undefined ||
      from.tabIndex === to.tabIndex
    ) {
      const ids = getPanelIds(source.tree);
      const [first, last] = [ids.indexOf(id), ids.indexOf(targetId)].sort((a, b) => a - b);
      if (!ids.slice(first, last).some(isContainerPanel)) {
        // The splits keep their places and sizes
        return finish(setLayoutTree(state, from, movePanelInOrder(source.tree, id, targetId)));
      }
    } else if (getPanelIds(source.tree).length === 1 && getPanelIds(target.tree).length === 1) {
      // Each fills its tab: move the tab, with its title
      const config = state.configById[from.tabPanelId];
      const tabs = getTabs(config);
      const shown = tabs[getActiveTabIndex(config)]!;
      tabs.splice(to.tabIndex, 0, ...tabs.splice(from.tabIndex, 1));
      return {
        ...state,
        configById: {
          ...state.configById,
          [from.tabPanelId]: { ...config, tabs, activeTabIdx: tabs.indexOf(shown) },
        },
      };
    }
  }
  const order = getLeafPanelIds(state);
  return addPanel(state, {
    id,
    position: order.indexOf(id) < order.indexOf(targetId) ? "right" : "left",
    targetPanelId: targetId,
  });
}

/** Move `panelIds` into the group holding `targetPanelId` as tabs. */
function groupPanels(
  panelsState: LayoutData,
  targetPanelId: string,
  panelIds: readonly string[],
): LayoutData {
  // Selections can outlive their panels; ignore ids that are no longer in the layout.
  const present = new Set(getAllPanelIds(panelsState));
  if (!present.has(targetPanelId)) {
    return panelsState;
  }
  let result = panelsState;
  for (const id of panelIds) {
    if (id !== targetPanelId && present.has(id)) {
      result = addPanel(result, { id, position: "center", targetPanelId });
    }
  }
  return showPanel(result, targetPanelId);
}

export default function (panelsState: Readonly<LayoutData>, action: PanelsActions): LayoutData {
  const result = reduce(panelsState, action);
  // Moving or closing panels collapses a Tab panel left with one tab; editing its tabs doesn't.
  if (
    action.type !== "CLOSE_PANEL" &&
    action.type !== "ADD_PANEL" &&
    action.type !== "MOVE_PANEL"
  ) {
    return result;
  }
  const collapsed = collapseLeftTabPanels(panelsState, result);
  return collapsed === result ? result : finish(collapsed);
}

function reduce(panelsState: Readonly<LayoutData>, action: PanelsActions): LayoutData {
  // start the newPanelsState as the current panels state so if there are no changes the identity
  // of the panels state object remains the same
  switch (action.type) {
    case "CHANGE_PANEL_LAYOUT":
      return changePanelLayout(panelsState, action.payload);

    case "SAVE_PANEL_CONFIGS": {
      const { globalVariables } = action.payload;
      const saved = savePanelConfigs(
        globalVariables ? setGlobalVariables(panelsState, globalVariables) : panelsState,
        action.payload,
      );
      // Removing a tab of a Tab panel in the layout removes the panels in it. Configs saved for a
      // Tab panel that is not in the layout yet (reopening a closed one) are kept.
      const present = new Set(getAllPanelIds(saved));
      const tabPanelChanged = action.payload.configs.some(
        ({ id }) => isContainerPanel(id) && present.has(id),
      );
      return tabPanelChanged ? finish(saved) : saved;
    }

    case "SAVE_FULL_PANEL_CONFIG":
      return saveFullPanelConfig(panelsState, action.payload);

    case "OVERWRITE_GLOBAL_DATA":
      return {
        ...panelsState,
        globalVariables: action.payload,
      };

    case "SET_GLOBAL_DATA":
      return setGlobalVariables(panelsState, action.payload);

    case "RENAME_GLOBAL_VARIABLE":
      return renameGlobalVariable(panelsState, action.payload);

    case "SET_USER_NODES": {
      const userNodes = { ...panelsState.userNodes };
      for (const [key, value] of Object.entries(action.payload)) {
        if (value == undefined) {
          delete userNodes[key];
        } else {
          userNodes[key] = value;
        }
      }
      return {
        ...panelsState,
        userNodes,
      };
    }

    case "SET_PLAYBACK_CONFIG":
      return {
        ...panelsState,
        playbackConfig: {
          ...panelsState.playbackConfig,
          ...action.payload,
        },
      };
    case "CLOSE_PANEL":
      return finish(removePanelsFromTrees(panelsState, [action.payload.id]));

    case "SPLIT_PANEL":
      return splitPanel(panelsState, action.payload);

    case "SWAP_PANEL":
      return swapPanel(panelsState, action.payload);

    case "ADD_PANEL":
      return addPanel(panelsState, action.payload);

    case "MOVE_PANEL":
      return movePanel(panelsState, action.payload);

    case "GROUP_PANELS":
      return groupPanels(panelsState, action.payload.targetPanelId, action.payload.panelIds);

    default:
      throw new Error("This reducer should only be used for panel actions");
  }

  return panelsState;
}
