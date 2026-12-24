// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Badge, IconButton, Tab, Tabs, Typography } from "@mui/material";
import { Suspense, lazy, useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useStyles } from "@digitalis/suite-base/components/Sidebars/NewSidebar.style";
import { NewSidebarProps } from "@digitalis/suite-base/components/Sidebars/types";
import Stack from "@digitalis/suite-base/components/Stack";
import { CloseIcon } from "@digitalis/theme/src/icons";

// Only shows when the tabs overflow: kept out of the startup bundle
const TabOverflowMenu = lazy(async () => ({
  default: (await import("@digitalis/suite-base/components/TabOverflowMenu")).TabOverflowMenu,
}));

export function NewSidebar<K extends string>({
  items,
  anchor,
  onClose,
  hasTabs = true,
  activeTab,
  setActiveTab,
}: NewSidebarProps<K>): React.JSX.Element {
  const { classes, cx } = useStyles();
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
            classes={{
              root: classes.badgeRoot,
              badge: classes.badge,
              invisible: classes.badgeInvisible,
              dot: classes.dot,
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
  }, [items, classes.badgeRoot, classes.badge, classes.badgeInvisible, classes.dot, anchor]);

  return (
    <Stack
      className={cx(classes.root, {
        [classes.anchorLeft]: anchor === "left",
        [classes.anchorRight]: anchor === "right",
      })}
      flexShrink={0}
      overflow="hidden"
      data-tourid={`sidebar-${anchor}`}
      data-testid={`sidebar-${anchor}`}
    >
      <div className={cx(classes.header, { [classes.strip]: hasTabs })}>
        {hasTabs ? (
          <>
            <Tabs
              slotProps={{ scroller: { ref: tabsRef } }}
              className={classes.tabs}
              textColor="inherit"
              // A narrow sidebar scrolls its tabs instead of cutting the last one off.
              variant="scrollable"
              scrollButtons={false}
              value={activeTab ?? false}
              onChange={handleTabChange}
            >
              {memoizedTabs}
            </Tabs>
            <Suspense fallback={undefined}>
              <TabOverflowMenu stripRef={tabsRef} className={classes.iconButton} />
            </Suspense>
          </>
        ) : (
          <Typography variant="subtitle2" noWrap className={classes.title}>
            {selectedItem?.title}
          </Typography>
        )}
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
