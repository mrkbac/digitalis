// SPDX-License-Identifier: MPL-2.0

import HandymanOutlinedIcon from "@mui/icons-material/HandymanOutlined";
import { ListItemIcon, ListItemText, MenuItem } from "@mui/material";
import { useContext, useState } from "react";
import { useTranslation } from "react-i18next";

import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { useContributeCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import { openOneOffPanel } from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import PanelCatalogContext from "@digitalis/suite-base/context/PanelCatalogContext";

import { AppBarIconButton } from "./AppBarIconButton";

/** Opens a panel for a quick look or action, without adding it to the layout. */
export function OneOffPanelMenu({ disabled }: { disabled: boolean }): React.ReactNode {
  const { t } = useTranslation("appBar");
  const { t: tCommands } = useTranslation("commandPalette");
  // App bars without a panel catalog (e.g. in tests) have nothing to offer
  const panels =
    useContext(PanelCatalogContext)
      ?.getPanels()
      .filter((info) => info.oneOff === true) ?? [];
  const [anchorEl, setAnchorEl] = useState<HTMLElement | undefined>();
  const open = anchorEl != undefined;
  useContributeCommands(() =>
    disabled || panels.length === 0
      ? []
      : [
          {
            id: "panel.quick",
            title: tCommands("quickPanel"),
            group: tCommands("groupPanel"),
            keywords: ["one-off", "temporary"],
            placeholder: tCommands("addPanelPlaceholder"),
            children: () =>
              panels.map(({ type, title, description }) => ({
                id: `panel.quick.${type}`,
                title,
                detail: description,
                run: () => {
                  openOneOffPanel(type);
                },
              })),
          },
        ],
  );
  if (panels.length === 0) {
    return undefined;
  }
  return (
    <>
      <AppBarIconButton
        className={open ? "Mui-selected" : undefined}
        color="inherit"
        disabled={disabled}
        id="one-off-panel-button"
        data-testid="OneOffPanelButton"
        title={t("quickPanels")}
        aria-label={t("quickPanels")}
        aria-controls={open ? "one-off-panel-menu" : undefined}
        aria-haspopup="true"
        aria-expanded={open ? "true" : undefined}
        onClick={(event) => {
          setAnchorEl(event.currentTarget);
        }}
      >
        <HandymanOutlinedIcon />
      </AppBarIconButton>
      <Menu
        id="one-off-panel-menu"
        anchorEl={anchorEl}
        open={open}
        onClose={() => {
          setAnchorEl(undefined);
        }}
        slotProps={{ list: { dense: true, "aria-labelledby": "one-off-panel-button" } }}
      >
        {panels.map(({ type, title, icon: Icon }) => (
          <MenuItem
            key={type}
            onClick={() => {
              // The button, not the menu item: the item goes away with the menu.
              openOneOffPanel(type, anchorEl);
              setAnchorEl(undefined);
            }}
          >
            {Icon && (
              <ListItemIcon>
                <Icon fontSize="small" />
              </ListItemIcon>
            )}
            <ListItemText>{title}</ListItemText>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
