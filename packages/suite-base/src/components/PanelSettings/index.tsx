// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as _ from "lodash-es";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useLatest } from "@digitalis/hooks";
import { SettingsTree } from "@digitalis/suite";
import { useConfigById } from "@digitalis/suite-base/PanelAPI";
import { PanelSideScope } from "@digitalis/suite-base/components/Compare/ComparedPanel";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import { useMessagePipelineGetter } from "@digitalis/suite-base/components/MessagePipeline";
import { useMonitorSetup } from "@digitalis/suite-base/components/MonitorSetupContext";
import {
  isOneOffPanelId,
  oneOffPanelId,
  useOneOffPanels,
} from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import { usePanelGuideStore } from "@digitalis/suite-base/components/PanelDocs/PanelGuide";
import { ActionMenu } from "@digitalis/suite-base/components/PanelSettings/ActionMenu";
import { buildSettingsTree } from "@digitalis/suite-base/components/PanelSettings/settingsTree";
import ToolbarIconButton from "@digitalis/suite-base/components/PanelToolbar/ToolbarIconButton";
import { PanelWindowContext } from "@digitalis/suite-base/components/PanelWindow";
import SettingsTreeEditor from "@digitalis/suite-base/components/SettingsTreeEditor";
import {
  SettingsHighlightContext,
  SettingsHighlightPickerContext,
  useSettingsHighlight,
} from "@digitalis/suite-base/components/SettingsTreeEditor/settingsHighlight";
import { ShareJsonModal } from "@digitalis/suite-base/components/ShareJsonModal";
import { SidebarContent } from "@digitalis/suite-base/components/SidebarContent";
import Stack from "@digitalis/suite-base/components/Stack";
import { useShownPanelStore } from "@digitalis/suite-base/components/shownPanelStore";
import {
  LayoutState,
  SelectedPanelActions,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
  useSelectedPanels,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import {
  PanelStateStore,
  usePanelStateStore,
} from "@digitalis/suite-base/context/PanelStateContext";
import { TimelineInteractionStateContext } from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { migrateSettingNames } from "@digitalis/suite-base/services/migrateLayout/migrateSettingNames";
import { Divider, Typography } from "@digitalis/suite-base/ui";
import { getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import {
  getAllPanelIds,
  getFallbackPanelId,
  getLeafPanelIds,
  getVisiblePanelIds,
  isTabPanel,
} from "@digitalis/suite-base/util/tabLayout";
import { InfoIcon } from "@digitalis/theme/src/icons";

const selectLayoutData = (state: LayoutState) => state.selectedLayout?.data;
const EMPTY_IDS: readonly string[] = [];

const selectIncrementSequenceNumber = (store: PanelStateStore) => store.incrementSequenceNumber;

const EMPTY_SETTINGS_TREE: SettingsTree = Object.freeze({
  actionHandler: () => undefined,
  nodes: {},
});

/**
 * The panel whose settings were shown last, and the focused panel at that time. Kept per selection:
 * a panel's own window and a guide demo each have their own.
 */
const lastShown = new WeakMap<
  SelectedPanelActions["setSelectedPanelIds"],
  { panelId: string; focusedPanelId: string | undefined }
>();

type PanelSettingsProps = React.PropsWithChildren<{
  disableToolbar?: boolean;
  selectedPanelIdsForTests?: readonly string[];
}>;

export default function PanelSettings({
  disableToolbar = false,
  selectedPanelIdsForTests,
}: PanelSettingsProps): React.JSX.Element {
  const { t } = useTranslation("panelSettings");
  const { t: tToolbar } = useTranslation("panelToolbar");
  const showPanelGuide = usePanelGuideStore((state) => state.show);
  const data = useCurrentLayoutSelector(selectLayoutData);
  const inWindow = useContext(PanelWindowContext)?.isOpen === true;
  const detached = useMonitorSetup()?.detachedPanelIds ?? EMPTY_IDS;
  const hidden = useMemo(
    () =>
      new Set(
        !inWindow && data
          ? detached.flatMap((id) => getAllPanelIds({ ...data, layout: { panels: [id] } }))
          : [],
      ),
    [data, detached, inWindow],
  );
  const visiblePanelIds = useMemo(
    () => (data ? getVisiblePanelIds(data).filter((id) => !hidden.has(id)) : []),
    [data, hidden],
  );
  const { selectedPanelIds: originalSelectedPanelIds, setSelectedPanelIds } = useSelectedPanels();
  const selectedPanelIds = useMemo(
    () => selectedPanelIdsForTests ?? originalSelectedPanelIds.filter((id) => !hidden.has(id)),
    [hidden, originalSelectedPanelIds, selectedPanelIdsForTests],
  );

  // Always show something. A panel still on screen (e.g. in another split) stays selected. When
  // nothing is selected, go back to the panel worked on last. When that or the selected panel went
  // off screen because its tab was switched away, or the Tab panel itself was selected (clicking its
  // tab strip), show the first panel of that tab.
  const singleId = selectedPanelIds.length === 1 ? selectedPanelIds[0] : undefined;
  // A narrow window shows one panel, whichever tab it is in, and goes to any panel once selected.
  // Other layouts (a guide demo's, the one loaded before) don't have that panel.
  const narrowPanelId = useShownPanelStore((state) => (inWindow ? undefined : state.shownPanelId));
  const leafPanelIds = useMemo(() => (data ? getLeafPanelIds(data) : []), [data]);
  const shownPanelId =
    narrowPanelId != undefined && leafPanelIds.includes(narrowPanelId) ? narrowPanelId : undefined;
  const reachablePanelIds = shownPanelId != undefined ? leafPanelIds : visiblePanelIds;
  const needsFallback =
    selectedPanelIds.length === 0 ||
    (singleId != undefined &&
      // A one-off panel is on screen without being in the layout
      !isOneOffPanelId(singleId) &&
      (!reachablePanelIds.includes(singleId) || isTabPanel(singleId)));
  const timelineInteraction = useContext(TimelineInteractionStateContext);
  const fallbackPanelId = useMemo(() => {
    if (!needsFallback || !data) {
      return undefined;
    }
    if (shownPanelId != undefined) {
      return shownPanelId;
    }
    if (singleId != undefined) {
      return getFallbackPanelId(data, singleId, hidden);
    }
    // Closing the sidebar or opening another of its pages cleared the selection. A panel touched
    // since then wins over the one whose settings were shown.
    const oneOffType = useOneOffPanels.getState().open?.type;
    const isOnScreen = (id: string) =>
      visiblePanelIds.includes(id) || (oneOffType != undefined && id === oneOffPanelId(oneOffType));
    const last = lastShown.get(setSelectedPanelIds);
    const focusedPanelId = timelineInteraction?.getState().focusedPanelId;
    const lastPanelId =
      focusedPanelId != undefined &&
      focusedPanelId !== last?.focusedPanelId &&
      isOnScreen(focusedPanelId) // not in a window of its own
        ? focusedPanelId
        : last?.panelId;
    return lastPanelId != undefined && isOnScreen(lastPanelId) && !isTabPanel(lastPanelId)
      ? lastPanelId
      : getFallbackPanelId(data, lastPanelId, hidden);
  }, [
    data,
    hidden,
    needsFallback,
    setSelectedPanelIds,
    shownPanelId,
    singleId,
    timelineInteraction,
    visiblePanelIds,
  ]);
  useEffect(() => {
    if (
      selectedPanelIdsForTests == undefined &&
      fallbackPanelId != undefined &&
      fallbackPanelId !== singleId
    ) {
      setSelectedPanelIds([fallbackPanelId]);
    }
  }, [fallbackPanelId, selectedPanelIdsForTests, setSelectedPanelIds, singleId]);

  const selectedPanelId = useMemo(
    () => (selectedPanelIds.length === 1 ? selectedPanelIds[0] : undefined),
    [selectedPanelIds],
  );

  // Automatically deselect the panel we were editing when the settings sidebar closes
  const onUnmountRef = useLatest(() => {
    if (selectedPanelId != undefined) {
      lastShown.set(setSelectedPanelIds, {
        panelId: selectedPanelId,
        focusedPanelId: timelineInteraction?.getState().focusedPanelId,
      });
      setSelectedPanelIds([]);
    }
  });
  useEffect(
    () => () => {
      onUnmountRef.current();
    },
    [onUnmountRef],
  );

  const panelCatalog = usePanelCatalog();
  const { getCurrentLayoutState: getCurrentLayout, savePanelConfigs } = useCurrentLayoutActions();
  const panelType = useMemo(
    () => (selectedPanelId != undefined ? getPanelTypeFromId(selectedPanelId) : undefined),
    [selectedPanelId],
  );
  const panelInfo = useMemo(
    () => (panelType != undefined ? panelCatalog.getPanelByType(panelType) : undefined),
    [panelCatalog, panelType],
  );

  const incrementSequenceNumber = usePanelStateStore(selectIncrementSequenceNumber);

  const [showShareModal, setShowShareModal] = useState(false);
  const shareModal = useMemo(() => {
    const panelConfigById = getCurrentLayout().selectedLayout?.data?.configById;
    if (selectedPanelId == undefined || !showShareModal || !panelConfigById) {
      return null;
    }
    return (
      <ShareJsonModal
        onRequestClose={() => {
          setShowShareModal(false);
        }}
        initialValue={panelConfigById[selectedPanelId] ?? {}}
        onChange={(config) => {
          savePanelConfigs({
            // Settings copied before they were renamed
            configs: Object.entries(migrateSettingNames({ [selectedPanelId]: config })).map(
              ([id, migrated]) => ({ id, config: migrated, override: true }),
            ),
          });
          incrementSequenceNumber(selectedPanelId);
        }}
        title={t("importOrExportSettings")}
      />
    );
  }, [
    getCurrentLayout,
    selectedPanelId,
    showShareModal,
    savePanelConfigs,
    incrementSequenceNumber,
    t,
  ]);

  const [config, , extensionSettings] = useConfigById(selectedPanelId);
  // A row the agent points at: open its parents so it can scroll there.
  const storeHighlightPath = useSettingsHighlight((state) =>
    state.panelId != undefined && state.panelId === selectedPanelId ? state.path : undefined,
  );
  const pickHighlight = useContext(SettingsHighlightPickerContext);
  const messagePipelineState = useMessagePipelineGetter();

  const storedSettingsTreeSelector = useCallback(
    (store: PanelStateStore) =>
      selectedPanelId != undefined ? store.settingsTrees[selectedPanelId] : undefined,
    [selectedPanelId],
  );
  const storedSettingsTree = usePanelStateStore(storedSettingsTreeSelector);
  const settingsTree = useMemo(
    () =>
      buildSettingsTree({
        config,
        extensionSettings,
        messagePipelineState,
        panelType,
        settingsTree: storedSettingsTree,
      }),
    [
      config,
      extensionSettings,
      messagePipelineState,
      panelType,
      storedSettingsTree,
      /**
       * The core issue is that settingsTrees object in the PanelStateStore is being
       * mutated on each render, leading to unnecessary calls to buildSettingsTree
       * To address this, we need to ensure that settingsTrees remains
       * referentially stable unless its actual content changes.
       */
    ],
  );
  // Picked anew from every tree; the same row keeps its path, or each change would point at it again
  const pickedPathRef = useRef<readonly string[] | undefined>(undefined);
  const pickedPath = settingsTree ? pickHighlight?.(settingsTree.nodes) : undefined;
  if (!_.isEqual(pickedPath, pickedPathRef.current)) {
    pickedPathRef.current = pickedPath;
  }
  const highlightPath = storeHighlightPath ?? pickedPathRef.current;

  const resetToDefaults = useCallback(() => {
    if (selectedPanelId) {
      savePanelConfigs({
        configs: [{ id: selectedPanelId, config: {}, override: true }],
      });
      incrementSequenceNumber(selectedPanelId);
    }
  }, [incrementSequenceNumber, savePanelConfigs, selectedPanelId]);

  if (selectedPanelId == undefined) {
    return <EmptyState>{t("selectAPanelToEditItsSettings")}</EmptyState>;
  }

  if (!config) {
    return <EmptyState>{t("loadingPanelSettings")}</EmptyState>;
  }

  const showTitleField = panelInfo != undefined && panelInfo.hasCustomToolbar !== true;
  const hasPanelGuide = panelInfo?.docs != undefined;
  const title = panelInfo?.title ?? t("unknown");

  return (
    <SidebarContent
      disablePadding
      disableToolbar={disableToolbar}
      title={t("currentSettingsPanelName", { title })}
      trailingItems={[
        <ActionMenu
          key={1}
          onReset={resetToDefaults}
          onShare={() => {
            setShowShareModal(true);
          }}
        />,
      ]}
    >
      {shareModal}
      <Stack gap={2} justifyContent="flex-start" flex="auto">
        <Stack flex="auto">
          {(settingsTree != undefined || hasPanelGuide) && (
            <>
              <Stack
                paddingLeft={0.75}
                direction="row"
                alignItems="center"
                justifyContent="space-between"
              >
                <Typography variant="subtitle2">{t("panelName", { title })}</Typography>
                <Stack direction="row" alignItems="center">
                  {hasPanelGuide && (
                    <ToolbarIconButton
                      aria-label={tToolbar("panelInfo")}
                      title={tToolbar("panelInfo")}
                      onClick={() => {
                        showPanelGuide(panelType);
                      }}
                    >
                      <InfoIcon />
                    </ToolbarIconButton>
                  )}
                  <ActionMenu
                    fontSize="small"
                    onReset={resetToDefaults}
                    onShare={() => {
                      setShowShareModal(true);
                    }}
                  />
                </Stack>
              </Stack>
              <Divider />
            </>
          )}
          {settingsTree || showTitleField ? (
            <PanelSideScope panelType={panelType} config={config}>
              <SettingsHighlightContext.Provider value={highlightPath}>
                <SettingsTreeEditor
                  key={selectedPanelId}
                  settings={
                    highlightPath != undefined && settingsTree != undefined
                      ? { ...settingsTree, focusedPath: highlightPath }
                      : (settingsTree ?? EMPTY_SETTINGS_TREE)
                  }
                  variant="panel"
                />
              </SettingsHighlightContext.Provider>
            </PanelSideScope>
          ) : (
            <Stack flex="auto" alignItems="center" justifyContent="center" paddingX={1}>
              <Typography variant="body2" align="center" color="textSecondary">
                {t("panelDoesNotHaveSettings")}
              </Typography>
            </Stack>
          )}
        </Stack>
      </Stack>
    </SidebarContent>
  );
}
