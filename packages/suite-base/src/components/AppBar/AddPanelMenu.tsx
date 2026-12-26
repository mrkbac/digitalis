// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { PaperProps, PopoverPosition, PopoverReference } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { selectSortedTopics } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { PanelCatalog, PanelCatalogDialog } from "@digitalis/suite-base/components/PanelCatalog";
import useAddPanel from "@digitalis/suite-base/hooks/useAddPanel";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";

const useStyles = makeStyles()((theme) => ({
  menuList: {
    minWidth: 270,
    paddingBottom: theme.spacing(1),
  },
  hidden: {
    visibility: "hidden",
  },
}));

type AddPanelProps = {
  anchorEl?: HTMLElement;
  anchorPosition?: PopoverPosition;
  anchorReference?: PopoverReference;
  disablePortal?: boolean;
  handleClose: () => void;
  /** A panel was picked, right before `handleClose`. */
  onAdd?: () => void;
  open: boolean;
};

export function AddPanelMenu(props: AddPanelProps): React.JSX.Element {
  const { classes } = useStyles();
  const { anchorEl, anchorPosition, anchorReference, disablePortal, handleClose, onAdd, open } =
    props;
  const addPanel = useAddPanel();
  const topics = useMessagePipeline(selectSortedTopics);
  // While a panel is dragged out of the menu, the menu stays mounted (removing the drag source ends
  // the drag in Chrome) but is hidden so its backdrop doesn't cover the layout's drop targets.
  const [dragging, setDragging] = useState(false);
  const narrow = useNarrowWindow();
  const { t } = useTranslation("addPanel");

  if (narrow) {
    // No layout to drag into: a tap adds the panel
    return (
      <PanelCatalogDialog open={open} title={t("addPanel")} onClose={handleClose}>
        <PanelCatalog
          topics={topics}
          onPanelSelect={(selection) => {
            addPanel(selection);
            onAdd?.();
            handleClose();
          }}
        />
      </PanelCatalogDialog>
    );
  }

  return (
    <Menu
      id="add-panel-menu"
      anchorEl={anchorEl}
      anchorPosition={anchorPosition}
      anchorReference={anchorReference}
      disablePortal={disablePortal}
      open={open}
      onClose={handleClose}
      className={dragging ? classes.hidden : undefined}
      onDragEnd={() => {
        setDragging(false);
        handleClose();
      }}
      slotProps={{
        list: {
          dense: true,
          disablePadding: true,
          "aria-labelledby": "add-panel-button",
          className: classes.menuList,
        },
        paper: {
          "data-tourid": "add-panel-menu",
        } as Partial<PaperProps & { "data-tourid"?: string }>,
      }}
      anchorOrigin={{
        horizontal: "left",
        vertical: "bottom",
      }}
      transformOrigin={{
        vertical: "top",
        horizontal: "left",
      }}
    >
      <PanelCatalog
        isMenu
        topics={topics}
        onDragStart={() => {
          setDragging(true);
        }}
        onPanelSelect={(selection) => {
          addPanel(selection);
          onAdd?.();
          handleClose();
        }}
      />
    </Menu>
  );
}
