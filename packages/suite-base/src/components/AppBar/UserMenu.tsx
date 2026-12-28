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
import { useContributeCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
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
  useContributeOrganizationCommands(loginLabel, confirm, t);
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

/** Asks first: logging out reloads the app. */
async function confirmLogout(
  { session, logout }: Extract<OrganizationState, { status: "authenticated" }>,
  confirm: ReturnType<typeof useConfirm>[0],
  t: TFunction<"appBar">,
): Promise<void> {
  const action = await confirm({
    title: t("logOutTitle"),
    prompt: t("logOutPrompt", { name: session.user.displayName }),
    ok: t("logOut"),
    variant: "danger",
  });
  if (action === "ok") {
    logout();
  }
}

/** The server's links that are safe to open, labeled with their organization. */
function organizationLinks(
  session: Extract<OrganizationState, { status: "authenticated" }>["session"],
): { id: string; url: string; label: string }[] {
  const organizationNames = new Map(session.organizations.map((org) => [org.id, org.displayName]));
  return session.links
    .filter((link) => isSafeUrl(link.url))
    .map(({ id, url, label, organizationId }) => {
      const name = organizationId != undefined ? organizationNames.get(organizationId) : undefined;
      return { id, url, label: name != undefined ? `${name}: ${label}` : label };
    });
}

/** The same actions as the menu, in the command palette. */
function useContributeOrganizationCommands(
  loginLabel: string,
  confirm: ReturnType<typeof useConfirm>[0],
  t: TFunction<"appBar">,
): void {
  const organization = useOrganization();
  const { t: tCommands } = useTranslation("commandPalette");
  useContributeCommands(() => {
    const group = tCommands("groupAccount");
    if (organization.status === "unauthenticated" && organization.login) {
      const { login } = organization;
      return [
        {
          id: "account.login",
          title: loginLabel,
          group,
          keywords: ["sign in"],
          run: () => {
            void login();
          },
        },
      ];
    }
    if (organization.status === "authenticated") {
      return [
        ...organizationLinks(organization.session).map(({ id, url, label }) => ({
          id: `account.link.${id}`,
          title: label,
          group,
          run: () => {
            window.open(url, "_blank", "noopener,noreferrer");
          },
        })),
        {
          id: "account.logout",
          title: t("logOut"),
          group,
          keywords: ["sign out"],
          run: () => {
            void confirmLogout(organization, confirm, t);
          },
        },
      ];
    }
    return [];
  });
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
      const { session } = organization;
      return [
        <ListSubheader key="user">{session.user.displayName}</ListSubheader>,
        ...organizationLinks(session).map(({ id, url, label }) => (
          <MenuItem
            key={`link-${id}`}
            component="a"
            href={url}
            onClick={onClose}
            target="_blank"
            rel="noopener noreferrer"
          >
            {label}
          </MenuItem>
        )),
        <MenuItem
          key="logout"
          onClick={() => {
            onClose();
            void confirmLogout(organization, confirm, t);
          }}
        >
          {t("logOut")}
        </MenuItem>,
      ];
    }
  }
}
