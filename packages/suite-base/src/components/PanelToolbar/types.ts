// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

export type PanelToolbarControlsProps = {
  additionalIcons?: React.ReactNode;
  isUnknownPanel: boolean;
};

export type PanelToolbarProps = {
  additionalIcons?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  /** The panel's icon and title as a tab on the strip; off where the panel draws its own tabs. */
  hasTab?: boolean;
  isUnknownPanel?: boolean;
};
