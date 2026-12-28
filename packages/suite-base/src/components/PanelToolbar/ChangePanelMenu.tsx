// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useCallback, useContext } from "react";
import { useTranslation } from "react-i18next";

import {
  PanelCatalog,
  PanelCatalogDialog,
  PanelSelection,
} from "@digitalis/suite-base/components/PanelCatalog";
import PanelContext from "@digitalis/suite-base/components/PanelContext";
import { useCurrentLayoutActions } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { Paper, Popper, useClickAway } from "@digitalis/suite-base/ui";

import classes from "./ChangePanelMenu.module.css";

/** Panel catalog submenu that swaps the current panel for the selected type. */
export default function ChangePanelMenu({
  anchorEl,
  onClose,
}: {
  anchorEl?: HTMLElement;
  onClose: () => void;
}): React.JSX.Element {
  const panelContext = useContext(PanelContext);
  const { swapPanel } = useCurrentLayoutActions();
  const open = Boolean(anchorEl);
  const narrow = useNarrowWindow();
  const { t } = useTranslation("panelToolbar");

  const handleSwap = useCallback(
    (originalId?: string) =>
      ({ type, config }: PanelSelection) => {
        // Reselecting current panel type is a no-op.
        if (type === panelContext?.type) {
          onClose();
          return;
        }

        swapPanel({ originalId: originalId ?? "", type, config: config ?? {} });
      },
    [onClose, panelContext?.type, swapPanel],
  );

  const clickAway = useClickAway<HTMLDivElement>(
    open && !narrow
      ? (event) => {
          // Clicking the menu item that opened this submenu keeps it open. No `instanceof
          // Node`: a panel in its own window has nodes of another class.
          if (anchorEl?.contains(event.target as Node) !== true) {
            onClose();
          }
        }
      : undefined,
  );

  if (narrow) {
    return (
      <PanelCatalogDialog open={open} title={t("changePanel")} onClose={onClose}>
        <PanelCatalog
          selectedPanelType={panelContext?.type}
          onPanelSelect={handleSwap(panelContext?.id)}
        />
      </PanelCatalogDialog>
    );
  }

  return (
    <Popper
      id="change-panel-menu"
      open={open}
      onClose={onClose}
      anchorEl={anchorEl}
      placement="right-start"
      style={{ zIndex: 10000 }}
    >
      <Paper elevation={8} className={classes.paper} {...clickAway}>
        <PanelCatalog
          mode="list"
          isMenu
          selectedPanelType={panelContext?.type}
          onPanelSelect={handleSwap(panelContext?.id)}
        />
      </Paper>
    </Popper>
  );
}
