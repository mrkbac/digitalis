// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { DragEvent, useCallback, useContext, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { PanelVisibleContext } from "@digitalis/suite-base/components/DockPanelContext";
import Panel from "@digitalis/suite-base/components/Panel";
import { PanelIconButton, usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import { getDroppedPanel } from "@digitalis/suite-base/components/PanelCatalog/panelDrag";
import { usePanelContext } from "@digitalis/suite-base/components/PanelContext";
import { UnconnectedPanelLayout } from "@digitalis/suite-base/components/PanelLayout";
import {
  TabTitleInput,
  isPanelBeingDragged,
  useDragHoverActivation,
} from "@digitalis/suite-base/components/PanelTab";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import { TabOverflowMenu } from "@digitalis/suite-base/components/TabOverflowMenu";
import {
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { LayoutNode } from "@digitalis/suite-base/types/layouts";
import { SaveConfig } from "@digitalis/suite-base/types/panels";
import { ButtonBase } from "@digitalis/suite-base/ui";
import { findShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";
import { PANEL_TITLE_CONFIG_KEY, getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import { getPanelIds } from "@digitalis/suite-base/util/layoutTree";
import {
  TAB_PANEL_TYPE,
  TabPanelConfig,
  getActiveTabIndex,
  getTabs,
} from "@digitalis/suite-base/util/tabLayout";

import { TAB_BUTTONS } from "./buttons";
import classes from "./index.module.css";
import { TAB_SHORTCUTS } from "./shortcuts";

type TabButtonProps = {
  title: string;
  /** Id of the tab panel content the tab controls. */
  contentId: string;
  isActive: boolean;
  /** The tab shows another Tab panel at its top. */
  isOverTabs: boolean;
  onSelect: () => void;
  onRename: (title: string) => void;
  onClose: () => void;
  onDropPanel: (event: DragEvent<HTMLElement>) => void;
};

/**
 * One tab of the Tab panel. Click shows it, double-click renames it. Resting a dragged panel on it
 * shows it, so the panel can be dropped into its layout; dropping on the tab itself adds the panel.
 */
function TabButton(props: TabButtonProps): React.JSX.Element {
  const { title, contentId, isActive, isOverTabs, onSelect, onRename, onClose, onDropPanel } =
    props;
  const { t } = useTranslation("panelToolbar");
  const [editing, setEditing] = useState(false);
  const [isOver, setIsOver] = useState(false);
  const hover = useDragHoverActivation(onSelect);
  const closeTitle = usePanelButtonTitle(TAB_BUTTONS.close);
  const CloseIcon = TAB_BUTTONS.close.icon;

  if (editing) {
    return (
      // Over the tab, which keeps its size, so that the tabs after it stay where they are
      <div
        className={cx(
          classes.tab,
          isActive && classes.active,
          isActive && isOverTabs && classes.activeOverTabs,
          !isActive && classes.resting,
        )}
      >
        <span className={cx(classes.title, classes.replaced)}>{title}</span>
        <CloseIcon fontSize="inherit" className={classes.replaced} />
        <TabTitleInput
          className={classes.titleInput}
          initialTitle={title}
          onSave={onRename}
          onDone={() => {
            setEditing(false);
          }}
        />
      </div>
    );
  }
  return (
    <div
      role="tab"
      aria-selected={isActive}
      aria-controls={contentId}
      tabIndex={0}
      aria-label={title}
      // Read as the tab's description, after its name
      title={t("doubleClickToRename")}
      data-testid="tab-panel-tab"
      className={cx(
        classes.tab,
        isActive && classes.active,
        isActive && isOverTabs && classes.activeOverTabs,
        !isActive && classes.resting,
        isOver && isActive && classes.dropOver,
        isOver && !isActive && classes.dropOverResting,
      )}
      onClick={onSelect}
      onKeyDown={(event) => {
        // Keys on the close button are the button's own.
        if (event.target !== event.currentTarget) {
          return;
        }
        const shortcut = findShortcut(TAB_SHORTCUTS, event);
        if (shortcut?.id === "tab.select") {
          event.preventDefault();
          onSelect();
        } else if (shortcut?.id === "tab.rename") {
          event.preventDefault();
          setEditing(true);
        }
      }}
      onDoubleClick={() => {
        setEditing(true);
      }}
      onDragEnter={(event) => {
        setIsOver(true);
        hover.onDragEnter(event);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsOver(false);
        }
        hover.onDragLeave(event);
      }}
      onDragOver={(event) => {
        if (isPanelBeingDragged(event.dataTransfer)) {
          event.preventDefault();
        }
      }}
      onDrop={(event) => {
        setIsOver(false);
        hover.onDrop();
        onDropPanel(event);
      }}
    >
      <span className={classes.title}>{title}</span>
      <ButtonBase
        className={cx(classes.close, "close")}
        title={closeTitle}
        aria-label={t("closeTab", { title })}
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
      >
        <CloseIcon fontSize="inherit" />
      </ButtonBase>
    </div>
  );
}

/** The layout in one tab; its changes are saved to that tab. */
function TabLayout(props: {
  tabPanelId: string;
  index: number;
  layout: LayoutNode | undefined;
}): React.JSX.Element {
  const { tabPanelId, index, layout } = props;
  const { changePanelLayout } = useCurrentLayoutActions();
  const onChange = useCallback(
    (newLayout: LayoutNode | undefined) => {
      changePanelLayout({ layout: newLayout, tab: { panelId: tabPanelId, index } });
    },
    [changePanelLayout, index, tabPanelId],
  );
  return <UnconnectedPanelLayout layout={layout} onChange={onChange} tabId={tabPanelId} />;
}

type Props = { config: TabPanelConfig; saveConfig: SaveConfig<TabPanelConfig> };

/**
 * Tabs that each hold a whole panel layout, which can be split like the root layout. It is created
 * by stacking panels onto each other. It keeps any number of tabs; closing its last tab closes it.
 */
function TabPanel({ config, saveConfig }: Props): React.JSX.Element {
  const { id: panelId } = usePanelContext();
  const { t } = useTranslation("panelToolbar");
  const { addPanel, closePanel } = useCurrentLayoutActions();
  const panelCatalog = usePanelCatalog();
  // Stable while the tabs don't change, so the title selector below stays stable too.
  const rawTabs = config.tabs;
  const tabs = useMemo(() => getTabs({ tabs: rawTabs }), [rawTabs]);

  // A tab without its own title is named after the panels in it.
  const contentTitlesSelector = useCallback(
    (state: LayoutState) =>
      tabs
        .map((tab) =>
          getPanelIds(tab.layout)
            .map((id) => {
              const custom = state.selectedLayout?.data?.configById[id]?.[PANEL_TITLE_CONFIG_KEY];
              if (typeof custom === "string" && custom !== "") {
                return custom;
              }
              const type = getPanelTypeFromId(id);
              return panelCatalog.getPanelByType(type)?.title ?? type;
            })
            .join(" + "),
        )
        .join("\n"),
    [panelCatalog, tabs],
  );
  const contentTitles = useCurrentLayoutSelector(contentTitlesSelector).split("\n");
  const tabsOverTabs = tabs.map(
    (tab) => getPanelTypeFromId(getPanelIds(tab.layout)[0] ?? "") === TAB_PANEL_TYPE,
  );
  const activeIdx = getActiveTabIndex(config);
  const visible = useContext(PanelVisibleContext);
  const contentId = `${panelId}-tabpanel`;
  const stripRef = useRef<HTMLDivElement>(null);

  const select = useCallback(
    (index: number) => {
      if (index !== activeIdx) {
        saveConfig({ activeTabIdx: index });
      }
    },
    [activeIdx, saveConfig],
  );

  const rename = (index: number, title: string) => {
    saveConfig({ tabs: tabs.map((tab, i) => (i === index ? { ...tab, title } : tab)) });
  };

  const close = (index: number) => {
    // Closing the last tab closes the Tab panel, which would show nothing.
    if (tabs.length === 1 && config.isWindow !== true) {
      closePanel({ id: panelId });
      return;
    }
    // Closing a tab removes its panels; their configs go with it.
    saveConfig({
      tabs:
        config.isWindow === true && tabs.length === 1
          ? [{ title: "1" }]
          : tabs.filter((_tab, i) => i !== index),
      activeTabIdx: index < activeIdx || activeIdx === tabs.length - 1 ? activeIdx - 1 : activeIdx,
    });
  };

  // Stacking a panel onto this Tab panel adds it as a new tab.
  const addAsTab = (event: DragEvent<HTMLElement>) => {
    if (event.defaultPrevented) {
      return;
    }
    const dropped = getDroppedPanel(event.dataTransfer);
    if (!dropped) {
      return;
    }
    event.preventDefault();
    addPanel({
      id: dropped.id,
      config: dropped.config,
      position: "center",
      targetPanelId: panelId,
    });
  };

  // Own title, else the panels in it, else a placeholder for a tab that is still empty.
  const tabTitle = (title: string, content: string | undefined) =>
    title !== "" ? title : content != undefined && content !== "" ? content : t("newTab");

  // An empty tab shows the panel picker, so tabs can be opened and named first and filled later.
  const addNewTab = () => {
    saveConfig({ tabs: [...tabs, { title: "" }], activeTabIdx: tabs.length });
  };

  const dropPanel = (index: number, event: DragEvent<HTMLElement>) => {
    const dropped = getDroppedPanel(event.dataTransfer);
    if (!dropped) {
      return;
    }
    event.preventDefault();
    // Show the tab first: panels without a target go into the shown tab.
    select(index);
    addPanel({
      id: dropped.id,
      config: dropped.config,
      position: "right",
      tabId: panelId,
    });
  };

  return (
    <div className={classes.root}>
      <PanelToolbar
        className={cx(classes.toolbar, tabsOverTabs.includes(true) && classes.toolbarOverTabs)}
        hasName={false}
        additionalIcons={
          <PanelIconButton button={TAB_BUTTONS.add} data-testid="add-tab" onClick={addNewTab} />
        }
      >
        <div
          ref={stripRef}
          className={classes.strip}
          role="tablist"
          // The outer layout leaves drags over the tab strip to it.
          data-tab-strip
          onDragOver={(event) => {
            if (isPanelBeingDragged(event.dataTransfer)) {
              event.preventDefault();
            }
          }}
          onDrop={addAsTab}
        >
          {tabs.map((tab, index) => (
            <TabButton
              // Tabs have no ids; the index is their identity.
              key={index}
              title={tabTitle(tab.title, contentTitles[index])}
              contentId={contentId}
              isActive={index === activeIdx}
              isOverTabs={tabsOverTabs[index] === true}
              onSelect={() => {
                select(index);
              }}
              onRename={(title) => {
                rename(index, title);
              }}
              onClose={() => {
                close(index);
              }}
              onDropPanel={(event) => {
                dropPanel(index, event);
              }}
            />
          ))}
        </div>
        <TabOverflowMenu stripRef={stripRef} />
      </PanelToolbar>
      <div className={classes.content} role="tabpanel" id={contentId}>
        {/* Every tab stays mounted, so switching tabs is instant and keeps panels' data. */}
        {tabs.map((tab, index) => (
          <div
            // Tabs have no ids; the index is their identity.
            key={index}
            className={cx(classes.tabContent, index !== activeIdx && classes.hiddenTab)}
          >
            <PanelVisibleContext.Provider value={visible && index === activeIdx}>
              <TabLayout tabPanelId={panelId} index={index} layout={tab.layout} />
            </PanelVisibleContext.Provider>
          </div>
        ))}
      </div>
    </div>
  );
}

TabPanel.panelType = TAB_PANEL_TYPE;
// Added from the panel list: two empty tabs, both showing the panel picker until filled.
TabPanel.defaultConfig = { activeTabIdx: 0, tabs: [{ title: "" }, { title: "" }] };

export default Panel(TabPanel);
