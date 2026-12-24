// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BadgeProps, SvgIcon } from "@mui/material";
import { PropsWithChildren } from "react";

export type SidebarItemBadge = {
  color?: BadgeProps["color"];
  /** A count, or a plain dot when unset */
  count?: number;
  /** Said with the tab's name to screen readers, e.g. "working" */
  label?: string;
};

export type SidebarItem = {
  badge?: SidebarItemBadge;
  component?: React.ComponentType;
  title: string;
  /** Stands for the view in the activity bar. */
  icon?: typeof SvgIcon;
  /** Stays mounted once opened, hidden behind other tabs, so work it runs (an agent's answer) goes on. */
  keepMounted?: true;
};

export type NewSidebarProps<K> = {
  items: Map<K, SidebarItem>;
  anchor: "right" | "left";
  onClose: () => void;
  /** The view is picked elsewhere, in the activity bar: its name shows instead of the tabs. */
  hasTabs?: boolean;
  activeTab: K | undefined;
  setActiveTab: (newValue: K) => void;
};

export type SidebarProps<LeftKey, RightKey> = PropsWithChildren<{
  leftItems: Map<LeftKey, SidebarItem>;
  selectedLeftKey: LeftKey | undefined;
  onSelectLeftKey: (item: LeftKey | undefined) => void;
  leftSidebarSize: number | undefined;
  setLeftSidebarSize: (size: number | undefined) => void;

  rightItems: Map<RightKey, SidebarItem>;
  selectedRightKey: RightKey | undefined;
  onSelectRightKey: (item: RightKey | undefined) => void;
  rightSidebarSize: number | undefined;
  setRightSidebarSize: (size: number | undefined) => void;
  /** Space at the window's edges, so that sidebars and panels look like sheets on the canvas. */
  hasGutter?: boolean;
  /** The left sidebar's views as icons along the window's edge, unless the window is narrow. */
  hasActivityBar?: boolean;
}>;
