// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import memoizeWeak from "memoize-weak";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { useLatest } from "@digitalis/hooks";
import { Immutable } from "@digitalis/suite";
import { useConfigById } from "@digitalis/suite-base/PanelAPI";
import {
  SettingExpressionsContext,
  SettingExpressionsEditor,
} from "@digitalis/suite-base/components/SettingExpressions/SettingExpressionsContext";
import {
  SETTING_EXPRESSIONS_CONFIG_KEY,
  settingExpressions,
  withSettingExpression,
} from "@digitalis/suite-base/components/SettingExpressions/config";
import { FieldEditor } from "@digitalis/suite-base/components/SettingsTreeEditor/FieldEditor";
import classes from "@digitalis/suite-base/components/SettingsTreeEditor/SettingsTreeEditor.module.css";
import {
  EditorSettingsTree,
  EditorSettingsTreeAction,
  EditorSettingsTreeField,
  SettingsTreeEditorProps,
} from "@digitalis/suite-base/components/SettingsTreeEditor/types";
import Stack from "@digitalis/suite-base/components/Stack";
import { useSelectedPanels } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { usePanelStateStore } from "@digitalis/suite-base/context/PanelStateContext";
import { IconButton, TextField } from "@digitalis/suite-base/ui";
import { PANEL_TITLE_CONFIG_KEY, getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import { CloseIcon, SearchIcon } from "@digitalis/theme/src/icons";

import { NodeEditor } from "./NodeEditor";
import { scrollContainerOf, SettingsHighlightContext } from "./settingsHighlight";
import {
  forgetRemovedNodes,
  getSettingsView,
  restoreScroll,
  SettingsViewContext,
} from "./settingsView";
import { filterTreeNodes, isHiddenByFilter, prepareSettingsNodes } from "./utils";

const makeStablePath = memoizeWeak((key: string) => [key]);

export default function SettingsTreeEditor({
  variant,
  settings: lichtblickSettings,
}: Readonly<SettingsTreeEditorProps>): React.JSX.Element {
  // Foxglove extensions pass settings with Foxglove-only fields and get Foxglove-only actions back.
  const settings = lichtblickSettings as Immutable<EditorSettingsTree>;
  const { actionHandler, focusedPath } = settings;
  const { t } = useTranslation("settingsEditor");

  const { selectedPanelIds, setSelectedPanelIds } = useSelectedPanels();
  const selectedPanelId = useMemo(
    () => (selectedPanelIds.length === 1 ? selectedPanelIds[0] : undefined),
    [selectedPanelIds],
  );
  // The log editor shows in the same sidebar as a selected panel; keep its view separate.
  const [view] = useState(() =>
    getSettingsView(
      setSelectedPanelIds,
      variant === "log" ? variant : (selectedPanelId ?? variant),
    ),
  );
  const [filterText, setFilterTextState] = useState(view.filterText);
  const setFilterText = useCallback(
    (text: string) => {
      view.filterText = text;
      setFilterTextState(text);
    },
    [view],
  );

  const filteredNodes = useMemo(() => {
    if (filterText.length > 0) {
      return filterTreeNodes(settings.nodes, filterText);
    }
    return settings.nodes;
  }, [settings.nodes, filterText]);

  // A row the user is pointed at has to show. Only once per highlight: a filter typed later stays.
  const highlightPath = useContext(SettingsHighlightContext);
  const revealHighlight = useLatest((path: readonly string[]) => {
    if (isHiddenByFilter(settings.nodes, filteredNodes, path)) {
      setFilterText("");
    }
  });
  useEffect(() => {
    if (highlightPath && highlightPath !== view.seenFocus) {
      revealHighlight.current(highlightPath);
    }
  }, [highlightPath, revealHighlight, view]);

  // Layout effects, so that the first frame shows the settings as they were left
  const gridRef = useRef<HTMLDivElement>(null);
  const cancelRestoreRef = useRef<() => void>(undefined);
  const latestFocusedPath = useLatest(focusedPath);
  useLayoutEffect(() => {
    const scroller = gridRef.current ? scrollContainerOf(gridRef.current) : undefined;
    if (!gridRef.current || !scroller) {
      return undefined;
    }
    const isFocusNew =
      latestFocusedPath.current != undefined && latestFocusedPath.current !== view.seenFocus;
    const restoring = isFocusNew ? undefined : restoreScroll(view, scroller, gridRef.current);
    cancelRestoreRef.current = restoring?.cancel;
    return () => {
      if (restoring?.isPending() !== true) {
        view.scrollTop = scroller.scrollTop;
      }
      restoring?.cancel();
    };
  }, [latestFocusedPath, view]);
  // After the rows' own effects, which scroll to a new focused path
  useLayoutEffect(() => {
    if (focusedPath !== view.seenFocus) {
      view.seenFocus = undefined;
      if (focusedPath != undefined) {
        cancelRestoreRef.current?.();
      }
    }
  }, [focusedPath, view]);
  useLayoutEffect(
    () => () => {
      view.seenFocus = latestFocusedPath.current;
    },
    [latestFocusedPath, view],
  );

  const previousNodes = useRef(settings.nodes);
  useEffect(() => {
    forgetRemovedNodes(view, previousNodes.current, settings.nodes);
    previousNodes.current = settings.nodes;
  }, [settings.nodes, view]);

  const memoizedNodes = useMemo(() => {
    const preparedNodes = prepareSettingsNodes(filteredNodes);
    return preparedNodes.map(([key, root]) => ({
      key,
      actionHandler,
      defaultOpen: root.defaultExpansionState !== "collapsed",
      filter: filterText,
      focusedPath,
      path: makeStablePath(key),
      settings: root,
      unfilteredSettings: settings.nodes[key],
    }));
  }, [filteredNodes, actionHandler, filterText, focusedPath, settings.nodes]);

  const panelCatalog = usePanelCatalog();
  const panelType = useMemo(
    () => (selectedPanelId != undefined ? getPanelTypeFromId(selectedPanelId) : undefined),
    [selectedPanelId],
  );
  const panelInfo = useMemo(
    () => (panelType != undefined ? panelCatalog.getPanelByType(panelType) : undefined),
    [panelCatalog, panelType],
  );
  const [config, saveConfig] = useConfigById(selectedPanelId);
  const defaultPanelTitle = usePanelStateStore((state) =>
    selectedPanelId ? state.defaultTitles[selectedPanelId] : undefined,
  );
  const customPanelTitle =
    typeof config?.[PANEL_TITLE_CONFIG_KEY] === "string"
      ? config[PANEL_TITLE_CONFIG_KEY]
      : undefined;
  const panelTitleField = useMemo<EditorSettingsTreeField>(
    () => ({
      input: "string",
      label: t("title"),
      placeholder: defaultPanelTitle ?? panelInfo?.title,
      value: customPanelTitle,
    }),
    [customPanelTitle, defaultPanelTitle, panelInfo?.title, t],
  );
  const handleTitleChange = useCallback(
    (action: EditorSettingsTreeAction) => {
      if (action.action === "update" && action.payload.path[0] === PANEL_TITLE_CONFIG_KEY) {
        saveConfig({ [PANEL_TITLE_CONFIG_KEY]: action.payload.value });
      }
    },
    [saveConfig],
  );

  const expressions = settingExpressions(config);
  const expressionsEditor = useMemo(
    (): SettingExpressionsEditor | undefined =>
      variant === "log" || selectedPanelId == undefined
        ? undefined
        : {
            expressions,
            setExpression: (path, expression, globalVariables) => {
              const next = withSettingExpression(expressions, path, expression);
              saveConfig({ [SETTING_EXPRESSIONS_CONFIG_KEY]: next }, { globalVariables });
            },
          },
    [expressions, saveConfig, selectedPanelId, variant],
  );

  const showTitleField =
    filterText.length === 0 && panelInfo?.hasCustomToolbar !== true && variant !== "log";

  const handleFilterChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setFilterText(event.target.value);
    },
    [setFilterText],
  );

  return (
    <Stack fullHeight data-testid="settings-tree-editor">
      {settings.enableFilter === true && (
        <header className={classes.appBar}>
          <TextField
            id={`${variant}-settings-filter`}
            variant="filled"
            onChange={handleFilterChange}
            value={filterText}
            fullWidth
            placeholder={t("searchPanelSettings")}
            slotProps={{
              htmlInput: {
                "data-testid": `${variant}-settings-filter-input`,
              },
              input: {
                size: "small",
                startAdornment: (
                  <label className={classes.startAdornment} htmlFor="settings-filter">
                    <SearchIcon fontSize="small" />
                  </label>
                ),
                endAdornment: filterText && (
                  <IconButton
                    data-testid="clear-filter-button"
                    size="small"
                    title={t("clearSearch")}
                    onClick={() => {
                      setFilterText("");
                    }}
                    edge="end"
                  >
                    <CloseIcon fontSize="small" />
                  </IconButton>
                ),
              },
            }}
          />
        </header>
      )}
      <div className={classes.fieldGrid} ref={gridRef}>
        {showTitleField && (
          <>
            <Stack paddingBottom={0.5} style={{ gridColumn: "span 2" }} />
            <FieldEditor
              field={panelTitleField}
              path={[PANEL_TITLE_CONFIG_KEY]}
              actionHandler={handleTitleChange}
            />
          </>
        )}
        <SettingsViewContext.Provider value={view}>
          <SettingExpressionsContext value={expressionsEditor}>
            {memoizedNodes.map((nodeProps) => (
              <NodeEditor {...nodeProps} key={nodeProps.key} />
            ))}
          </SettingExpressionsContext>
        </SettingsViewContext.Provider>
      </div>
    </Stack>
  );
}
