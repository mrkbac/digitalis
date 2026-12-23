// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Divider, ListSubheader, MenuItem, PaperProps } from "@mui/material";
import { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { isSafeUrl } from "@digitalis/suite-base/api/organization/client";
import { Menu } from "@digitalis/suite-base/components/BackClosable";
import {
  OrganizationState,
  useOrganization,
} from "@digitalis/suite-base/context/OrganizationContext";
import type { IDataSourceFactory } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";

const useStyles = makeStyles()({
  menuList: {
    // Fixed: account items load after the menu is placed, and growing then pushes it off screen
    width: 280,

    "& .MuiMenuItem-root": {
      whiteSpace: "normal",
    },
  },
});

/**
 * Reserve space for organization accounts while their session loads.
 */
export function hasUserMenu(organization: OrganizationState): boolean {
  return (
    organization.status === "loading" ||
    organization.status === "authenticated" ||
    organization.status === "unavailable" ||
    (organization.status === "unauthenticated" && organization.login != undefined)
  );
}

type UserMenuProps = {
  accountSources: readonly IDataSourceFactory[];
  handleClose: () => void;
  anchorEl?: HTMLElement;
  open: boolean;
};

/** The account menu: login, the signed-in user, the server's links and logout. */
export function UserMenu({
  accountSources,
  anchorEl,
  handleClose,
  open,
}: UserMenuProps): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("appBar");
  const loginLabel = t(accountSources.length > 0 ? "signInToServer" : "logIn");
  // The modal lives outside the menu, which closes when log out is picked.
  const [confirm, confirmModal] = useConfirm();
  const organizationItems = useOrganizationMenuItems(handleClose, loginLabel, confirm, t);
  return (
    <>
      {confirmModal}
      <Menu
        anchorEl={anchorEl}
        id="user-menu"
        open={open}
        onClose={handleClose}
        slotProps={{
          list: {
            className: classes.menuList,
            dense: true,
          },
          paper: {
            "data-tourid": "user-menu",
          } as Partial<PaperProps & { "data-tourid"?: string }>,
        }}
      >
        {organizationItems}
        {organizationItems.length > 0 && accountSources.length > 0 && <Divider />}
        {open &&
          accountSources.map(({ id, AccountMenuItems }) =>
            AccountMenuItems ? <AccountMenuItems key={id} onClose={handleClose} /> : undefined,
          )}
      </Menu>
    </>
  );
}

/** Menu items for the organization status; empty when there is nothing to show. */
function useOrganizationMenuItems(
  onClose: () => void,
  loginLabel: string,
  confirm: ReturnType<typeof useConfirm>[0],
  t: TFunction<"appBar">,
): React.JSX.Element[] {
  const organization = useOrganization();
  switch (organization.status) {
    case "disabled":
    case "loading":
      return [];
    case "unavailable":
      return [
        <MenuItem key="unavailable" disabled>
          Organization server unavailable
        </MenuItem>,
      ];
    case "unauthenticated": {
      const { login } = organization;
      if (!login) {
        return [];
      }
      return [
        <MenuItem
          key="login"
          onClick={() => {
            onClose();
            void login();
          }}
        >
          {loginLabel}
        </MenuItem>,
      ];
    }
    case "authenticated": {
      const { session, logout } = organization;
      const organizationNames = new Map(
        session.organizations.map((org) => [org.id, org.displayName]),
      );
      const links = session.links.filter((link) => isSafeUrl(link.url));
      return [
        <ListSubheader key="user">{session.user.displayName}</ListSubheader>,
        ...links.map((link) => {
          const organizationName =
            link.organizationId != undefined
              ? organizationNames.get(link.organizationId)
              : undefined;
          return (
            <MenuItem
              key={`link-${link.id}`}
              component="a"
              href={link.url}
              onClick={onClose}
              target="_blank"
              rel="noopener noreferrer"
            >
              {organizationName != undefined ? `${organizationName}: ${link.label}` : link.label}
            </MenuItem>
          );
        }),
        <MenuItem
          key="logout"
          onClick={() => {
            onClose();
            void confirm({
              title: t("logOutTitle"),
              prompt: t("logOutPrompt", { name: session.user.displayName }),
              ok: t("logOut"),
              variant: "danger",
            }).then((action) => {
              if (action === "ok") {
                logout();
              }
            });
          }}
        >
          {t("logOut")}
        </MenuItem>,
      ];
    }
  }
}
