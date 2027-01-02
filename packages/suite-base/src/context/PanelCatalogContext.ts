// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { ComponentType, createContext, useContext } from "react";

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { PanelStatics } from "@digitalis/suite-base/components/types";
import { Namespace } from "@digitalis/suite-base/types";
import { PanelConfig } from "@digitalis/suite-base/types/panels";
import { KeyboardShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";
import type { SvgIconProps } from "@digitalis/theme";

export type PanelComponent = ComponentType<{ childId?: string; tabId?: string }> &
  PanelStatics<PanelConfig>;

export type PanelInfo = {
  title: string;
  type: string;
  description?: string;
  /** Extra search terms for the command palette, e.g. "tf" for the transform tree. */
  keywords?: readonly string[];
  thumbnail?: string;
  /** Small icon shown next to the title in panel pickers. */
  icon?: ComponentType<SvgIconProps>;
  /** In-app docs behind the panel toolbar's info button; loaded lazily. */
  docs?: () => Promise<{ default: PanelDocs }>;

  /** Set this to true if a panel has custom toolbar items and so cannot be renamed. */
  hasCustomToolbar?: boolean;

  /**
   * Offer the panel under "Open in …" for topics and fields (e.g. in the topic list). `topic`:
   * topics whose schema the panel's `docs` list (`openInSchemas`, else `schemas`); `field`: leaf
   * fields; `path`: any topic or field. Without `multiple` only one item at a time. The new panel
   * gets them through `config`, else through its message path drop.
   */
  openIn?: {
    kind: "topic" | "field" | "path";
    multiple?: boolean;
    /** Initial config showing exactly these topics */
    config?: (topics: readonly string[]) => PanelConfig;
  };

  /**
   * Offer the panel one-off, in a popover from the app bar for a quick look, without adding it to
   * the layout. Only for panels whose state is fine to lose when the popover closes.
   */
  oneOff?: boolean;

  /**
   * Whether the panel has to run while a narrow window shows another one, e.g. to alert. Others stop
   * there, so that they receive no data.
   */
  runsHidden?: (config: PanelConfig) => boolean;

  /** Keyboard shortcuts, listed in the shortcut overlay (`?`) when the panel is in the layout. */
  shortcuts?: readonly KeyboardShortcut[];

  /**
   * The panel module is a function to load the panel.
   * This is to support our lazy built-in panels
   */
  module: () => Promise<{ default: PanelComponent }>;
  config?: PanelConfig;
  extensionNamespace?: Namespace;
};

/** PanelCatalog describes the interface for getting available panels */
export interface PanelCatalog {
  /** get a list of the available panels */
  getPanels(): readonly PanelInfo[];

  /** Get panel information for a specific panel type (i.e. 3d, map, image, etc) */
  getPanelByType(type: string): PanelInfo | undefined;
}

const PanelCatalogContext = createContext<PanelCatalog | undefined>(undefined);
PanelCatalogContext.displayName = "PanelCatalogContext";

export function usePanelCatalog(): PanelCatalog {
  const panelCatalog = useContext(PanelCatalogContext);
  if (!panelCatalog) {
    throw new Error("A PanelCatalogContext provider is required to usePanelCatalog");
  }

  return panelCatalog;
}

export default PanelCatalogContext;
