// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { Suspense, lazy, useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import classes from "@digitalis/suite-base/components/Sidebars/NewSidebar.module.css";
import { NewSidebarProps } from "@digitalis/suite-base/components/Sidebars/types";
import Stack from "@digitalis/suite-base/components/Stack";
import { Badge, IconButton, Tab, Tabs } from "@digitalis/suite-base/ui";
import { CloseIcon } from "@digitalis/theme/src/icons";

// Only shows when the tabs overflow: kept out of the startup bundle
const TabOverflowMenu = lazy(async () => ({
  default: (await import("@digitalis/suite-base/components/TabOverflowMenu")).TabOverflowMenu,
}));

export function NewSidebar<K extends string>({
  items,
  anchor,
  onClose,
  activeTab,
  setActiveTab,
}: NewSidebarProps<K>): React.JSX.Element {
  const { t } = useTranslation("general");
  const tabsRef = useRef<HTMLDivElement>(null);

  const handleTabChange = useCallback(
    (_ev: React.SyntheticEvent, newValue: K) => {
      if (newValue !== activeTab) {
        setActiveTab(newValue);
      }
    },
    [activeTab, setActiveTab],
  );

  const selectedItem = activeTab != undefined ? items.get(activeTab) : undefined;
  const Selected = selectedItem?.component;
  // Kept tabs opened so far, rendered hidden while another tab shows.
  const [kept, setKept] = useState<readonly K[]>([]);
  if (activeTab != undefined && selectedItem?.keepMounted === true && !kept.includes(activeTab)) {
    setKept([...kept, activeTab]);
  }

  const memoizedTabs = useMemo(() => {
    return Array.from(items.entries(), ([key, item]) => (
      <Tab
        key={key}
        label={
          <Badge
            invisible={!item.badge}
            badgeContent={item.badge?.count}
            variant={item.badge && item.badge.count == undefined ? "dot" : "standard"}
            color={item.badge?.color}
            className={classes.badgeRoot}
            classes={{
              badge: cx(
                classes.badge,
                !item.badge && classes.badgeInvisible,
                item.badge && item.badge.count == undefined && classes.dot,
              ),
            }}
          >
            {item.title}
          </Badge>
        }
        value={key}
        // The badge count is not part of the name; a status label is
        aria-label={
          item.badge?.label != undefined ? `${item.title}, ${item.badge.label}` : item.title
        }
        data-testid={`${key}-${anchor}`}
      />
    ));
  }, [items, anchor]);

  return (
    <Stack
      className={cx(
        classes.root,
        anchor === "left" && classes.anchorLeft,
        anchor === "right" && classes.anchorRight,
      )}
      flexShrink={0}
      overflow="hidden"
      data-tourid={`sidebar-${anchor}`}
      data-testid={`sidebar-${anchor}`}
    >
      <div className={classes.header}>
        <Tabs
          slotProps={{ scroller: { ref: tabsRef } }}
          className={classes.tabs}
          textColor="inherit"
          // A narrow sidebar scrolls its tabs instead of cutting the last one off.
          variant="scrollable"
          value={activeTab ?? false}
          onChange={handleTabChange}
        >
          {memoizedTabs}
        </Tabs>
        <Suspense fallback={undefined}>
          <TabOverflowMenu stripRef={tabsRef} className={classes.iconButton} />
        </Suspense>
        <IconButton
          className={classes.iconButton}
          aria-label={t("closeSidebar")}
          onClick={onClose}
          size="small"
          data-testid={`sidebar-close-${anchor}`}
        >
          <CloseIcon fontSize="inherit" />
        </IconButton>
      </div>
      {activeTab != undefined && selectedItem?.keepMounted !== true && (
        <div className={classes.tabContent}>{Selected && <Selected />}</div>
      )}
      {kept.map((key) => {
        const Kept = items.get(key)?.component;
        return (
          Kept && (
            <div key={key} className={classes.tabContent} hidden={key !== activeTab}>
              <Kept />
            </div>
          )
        );
      })}
    </Stack>
  );
}
