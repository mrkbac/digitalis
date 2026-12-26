// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Alert, Button, Divider, IconButton, MenuItem } from "@mui/material";
import * as _ from "lodash-es";
import { useSnackbar } from "notistack";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAsyncFn } from "@digitalis/hooks";
import Logger from "@digitalis/log";
import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { LayoutTemplateMenu } from "@digitalis/suite-base/components/LayoutTemplates";
import Stack from "@digitalis/suite-base/components/Stack";
import {
  LayoutID,
  LayoutState,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { useLayoutManager } from "@digitalis/suite-base/context/LayoutManagerContext";
import { useOrganization } from "@digitalis/suite-base/context/OrganizationContext";
import {
  WorkspaceStoreSelectors,
  useWorkspaceStore,
} from "@digitalis/suite-base/context/Workspace/WorkspaceContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import useCallbackWithToast from "@digitalis/suite-base/hooks/useCallbackWithToast";
import { useLayoutActions } from "@digitalis/suite-base/hooks/useLayoutActions";
import { useLayoutFavorites } from "@digitalis/suite-base/hooks/useLayoutFavorites";
import { useLayoutNavigation } from "@digitalis/suite-base/hooks/useLayoutNavigation";
import { useLayoutTransfer } from "@digitalis/suite-base/hooks/useLayoutTransfer";
import { usePrompt } from "@digitalis/suite-base/hooks/usePrompt";
import { defaultPlaybackConfig } from "@digitalis/suite-base/providers/CurrentLayoutProvider/reducers";
import { layoutIsFavorite } from "@digitalis/suite-base/services/ILayoutManager";
import {
  Layout,
  layoutIsShared,
  personalLayoutCopy,
} from "@digitalis/suite-base/services/ILayoutStorage";
import { toError } from "@digitalis/suite-base/util/toError";
import { AddIcon, MoreIcon } from "@digitalis/theme/src/icons";

import LayoutSection from "./LayoutSection";
import { RecentlyDeletedDialog } from "./RestoreDialog";
import { useStyles } from "./index.style";
import { useShareLayoutDialog } from "./useShareLayoutDialog";

const log = Logger.getLogger(__filename);

const selectedLayoutIdSelector = (state: LayoutState) => state.selectedLayout?.id;

export default function LayoutBrowser({
  currentDateForStorybook,
}: React.PropsWithChildren<{
  menuClose?: () => void;
  currentDateForStorybook?: Date;
}>): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("layoutTemplates");
  const { enqueueSnackbar } = useSnackbar();
  const layoutManager = useLayoutManager();
  const [prompt, promptModal] = usePrompt();
  const organization = useOrganization();
  const organizations =
    organization.status === "authenticated"
      ? organization.session.organizations.filter((org) => org.permissions.includes("layouts:read"))
      : undefined;
  // "Local" only while they stay on this device.
  const isPersonalSynced =
    organization.status === "authenticated" && organization.storage.personalLayouts != undefined;
  const personalTitle = organizations && !isPersonalSynced ? "Local" : "Personal";
  const { t: tRestore } = useTranslation("layoutRestore");
  const restorableStorage =
    organization.status === "authenticated" && organization.storage.canRestoreDeleted()
      ? organization.storage
      : undefined;
  const [isDeletedOpen, setIsDeletedOpen] = useState(false);
  const [shareDialog, openShareDialog] = useShareLayoutDialog();
  const favorites = useLayoutFavorites();
  const isFavorite = useCallback(
    (layout: Layout) => layoutIsFavorite(favorites, layout),
    [favorites],
  );

  const currentLayoutId = useCurrentLayoutSelector(selectedLayoutIdSelector);
  const { onSelectLayout, state, dispatch } = useLayoutNavigation();
  const {
    onRenameLayout,
    onDuplicateLayout,
    onDeleteLayout,
    onRevertLayout,
    onOverwriteLayout,
    confirmModal,
  } = useLayoutActions({ state, dispatch, onSelectLayout });
  const { importLayout, exportLayout } = useLayoutTransfer();
  const onExportLayout = exportLayout;

  useLayoutEffect(() => {
    const busyListener = () => {
      dispatch({ type: "set-busy", value: layoutManager.isBusy() });
    };
    const onlineListener = () => {
      dispatch({ type: "set-online", value: layoutManager.isOnline });
    };
    const errorListener = () => {
      dispatch({ type: "set-error", value: layoutManager.error });
    };
    busyListener();
    onlineListener();
    errorListener();
    layoutManager.on("busychange", busyListener);
    layoutManager.on("onlinechange", onlineListener);
    layoutManager.on("errorchange", errorListener);
    return () => {
      layoutManager.off("busychange", busyListener);
      layoutManager.off("onlinechange", onlineListener);
      layoutManager.off("errorchange", errorListener);
    };
  }, [dispatch, layoutManager]);

  const [layouts, reloadLayouts] = useAsyncFn(
    async () => {
      const [shared, personal] = _.partition(
        await layoutManager.getLayouts(),
        layoutManager.supportsSharing ? layoutIsShared : () => false,
      );
      return {
        personal: personal.sort((a, b) => a.name.localeCompare(b.name)),
        shared: shared.sort((a, b) => a.name.localeCompare(b.name)),
      };
    },
    [layoutManager],
    { loading: true },
  );

  const sortedLayouts = useMemo(() => {
    if (!layouts.value) {
      return undefined;
    }
    // Sort a copy: sorting the loaded arrays in place would lose their alphabetical order.
    const favoritesFirst = (items: Layout[]) =>
      [...items].sort((a, b) => Number(!isFavorite(a)) - Number(!isFavorite(b)));
    return {
      personal: favoritesFirst(layouts.value.personal),
      shared: favoritesFirst(layouts.value.shared),
    };
  }, [isFavorite, layouts.value]);

  useEffect(() => {
    const processAction = async () => {
      if (!state.multiAction) {
        return;
      }

      const { ids, action } = state.multiAction;

      const id = ids[0];
      if (!id) {
        return;
      }

      try {
        switch (action) {
          case "delete":
            await layoutManager.deleteLayout({ id: id as LayoutID });
            break;
          case "duplicate": {
            const layout = await layoutManager.getLayout(id as LayoutID);
            if (layout) {
              await layoutManager.saveNewLayout(personalLayoutCopy(layout, `${layout.name} copy`));
            }
            break;
          }
          case "revert":
            await layoutManager.revertLayout({ id: id as LayoutID });
            break;
          case "save":
            await layoutManager.overwriteLayout({ id: id as LayoutID });
            break;
        }
        dispatch({ type: "shift-multi-action" });
      } catch (err: unknown) {
        enqueueSnackbar(`Error processing layouts: ${toError(err).message}`, {
          variant: "error",
        });
        dispatch({ type: "clear-multi-action" });
      }
    };

    processAction().catch((err: unknown) => {
      log.error(err);
    });
  }, [dispatch, enqueueSnackbar, layoutManager, state.multiAction]);

  useEffect(() => {
    const listener = () => void reloadLayouts();
    layoutManager.on("change", listener);
    return () => {
      layoutManager.off("change", listener);
    };
  }, [layoutManager, reloadLayouts]);

  // Start loading on first mount
  useEffect(() => {
    reloadLayouts().catch((err: unknown) => {
      log.error(err);
    });
  }, [reloadLayouts]);

  const { personal: personalExpanded, shared: sharedExpanded } = useWorkspaceStore(
    WorkspaceStoreSelectors.selectLayoutSectionExpanded,
  );
  const { layoutBrowserActions } = useWorkspaceActions();
  const { setPersonalSectionExpanded, setSharedSectionExpanded } = layoutBrowserActions;
  const togglePersonalExpanded = useCallback(() => {
    setPersonalSectionExpanded((expanded) => !expanded);
  }, [setPersonalSectionExpanded]);

  const toggleSharedExpanded = useCallback(() => {
    setSharedSectionExpanded((expanded) => !expanded);
  }, [setSharedSectionExpanded]);

  const [templateMenuAnchor, setTemplateMenuAnchor] = useState<HTMLElement | undefined>();
  const moreRef = useRef<HTMLButtonElement>(null);
  const [isMoreOpen, setIsMoreOpen] = useState(false);

  const createNewLayout = useCallbackWithToast(async () => {
    const now = currentDateForStorybook ?? new Date();
    const name = `Unnamed layout ${now.toLocaleDateString("en-US")} at ${now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
    const layoutData: Omit<LayoutData, "name" | "id"> = {
      configById: {},
      globalVariables: {},
      userNodes: {},
      playbackConfig: defaultPlaybackConfig,
    };
    const newLayout = await layoutManager.saveNewLayout({
      name,
      data: layoutData,
      permission: "CREATOR_WRITE",
    });
    await onSelectLayout(newLayout);
    setPersonalSectionExpanded(true);
  }, [currentDateForStorybook, layoutManager, onSelectLayout, setPersonalSectionExpanded]);

  const askShareTarget = useCallback(
    async (item: Layout): Promise<{ name: string; organizationId?: string } | undefined> => {
      if (organizations) {
        return await openShareDialog({ initialName: item.name, organizations });
      }
      const name = await prompt({
        title: "Share a copy with your organization",
        subText: "Shared layouts can be used and changed by other members of your organization.",
        initialValue: item.name,
        label: "Layout name",
      });
      return name != undefined ? { name } : undefined;
    },
    [openShareDialog, organizations, prompt],
  );

  const onShareLayout = useCallbackWithToast(
    async (item: Layout) => {
      const target = await askShareTarget(item);
      if (target != undefined) {
        const newLayout = await layoutManager.saveNewLayout({
          name: target.name,
          data: item.working?.data ?? item.baseline.data,
          permission: "ORG_WRITE",
          organizationId: target.organizationId,
          ...(item.untrusted && { untrusted: true }),
        });
        if (isFavorite(item)) {
          // The shared copy is a new layout: keep it as a favorite, like the original.
          await layoutManager.setFavorite(newLayout, { favorite: true }).catch((error: unknown) => {
            log.error("Failed to mark shared layout as favorite", error);
          });
        }
        setSharedSectionExpanded(true);
        await onSelectLayout(newLayout);
      }
    },
    [askShareTarget, isFavorite, layoutManager, onSelectLayout, setSharedSectionExpanded],
  );

  const onMakePersonalCopy = useCallbackWithToast(
    async (item: Layout) => {
      const newLayout = await layoutManager.makePersonalCopy({
        id: item.id,
        name: `${item.name} copy`,
      });
      setPersonalSectionExpanded(true);
      await onSelectLayout(newLayout);
    },
    [layoutManager, onSelectLayout, setPersonalSectionExpanded],
  );

  const pendingMultiAction = state.multiAction?.ids != undefined;

  const anySelectedModifiedLayouts = useMemo(() => {
    return [layouts.value?.personal ?? [], layouts.value?.shared ?? []]
      .flat()
      .some((layout) => layout.working != undefined && state.selectedIds.includes(layout.id));
  }, [layouts, state.selectedIds]);

  const sectionProps = {
    disablePadding: true,
    anySelectedModifiedLayouts,
    multiSelectedIds: state.selectedIds,
    selectedId: currentLayoutId,
    onSelect: onSelectLayout,
    onRename: onRenameLayout,
    onDuplicate: onDuplicateLayout,
    onDelete: onDeleteLayout,
    onShare: onShareLayout,
    onExport: onExportLayout,
    onOverwrite: onOverwriteLayout,
    onRevert: onRevertLayout,
    onMakePersonalCopy,
  };

  return (
    <Stack fullHeight flex="auto" overflow="auto" style={{ scrollbarGutter: "stable" }}>
      {promptModal}
      {shareDialog}
      {isDeletedOpen && restorableStorage && (
        <RecentlyDeletedDialog
          storage={restorableStorage}
          onClose={() => {
            setIsDeletedOpen(false);
          }}
        />
      )}
      {templateMenuAnchor && (
        <LayoutTemplateMenu
          anchorEl={templateMenuAnchor}
          onClose={() => {
            setTemplateMenuAnchor(undefined);
          }}
        />
      )}
      {state.error != undefined && (
        <Alert className={classes.alert} severity="error" data-testid="layout-sync-error">
          Layouts are not synced: {state.error.message}. Shared layouts may not be saved on the
          server; don’t rely on them surviving a reload until this is resolved.
        </Alert>
      )}
      {organization.status === "unauthenticated" && (
        <Alert
          className={classes.alert}
          severity="warning"
          data-testid="layout-logged-out"
          action={
            organization.login && (
              <Button color="inherit" size="small" onClick={() => void organization.login?.()}>
                Log in
              </Button>
            )
          }
        >
          You are logged out. Your organizations’ layouts are hidden until you log in.
        </Alert>
      )}
      {organization.status === "unavailable" && (
        <Alert className={classes.alert} severity="warning" data-testid="layout-server-unavailable">
          The organization server can’t be reached: {organization.error.message}. Your
          organizations’ layouts are hidden until it is back.
        </Alert>
      )}
      {confirmModal}
      <Stack fullHeight gap={1} style={{ pointerEvents: pendingMultiAction ? "none" : "auto" }}>
        <div className={classes.actions}>
          <Button
            variant="outlined"
            color="inherit"
            size="small"
            startIcon={<AddIcon />}
            className={classes.newLayout}
            data-testid="create-new-layout"
            onClick={createNewLayout}
          >
            {t("newLayout")}
          </Button>
          <IconButton
            ref={moreRef}
            size="small"
            title={t("moreActions")}
            aria-label={t("moreActions")}
            aria-haspopup="menu"
            aria-expanded={isMoreOpen}
            onClick={() => {
              setIsMoreOpen(true);
            }}
          >
            <MoreIcon fontSize="small" />
          </IconButton>
          <Menu
            open={isMoreOpen}
            anchorEl={moreRef.current}
            onClose={() => {
              setIsMoreOpen(false);
            }}
          >
            <MenuItem
              data-testid="layout-from-template"
              onClick={() => {
                setIsMoreOpen(false);
                setTemplateMenuAnchor(moreRef.current ?? undefined);
              }}
            >
              {t("fromTemplate")}…
            </MenuItem>
            <MenuItem
              data-testid="import-layout"
              onClick={() => {
                setIsMoreOpen(false);
                void importLayout();
              }}
            >
              {t("importFromFile")}…
            </MenuItem>
            {restorableStorage && <Divider />}
            {restorableStorage && (
              <MenuItem
                data-testid="recently-deleted"
                disabled={!state.online}
                onClick={() => {
                  setIsMoreOpen(false);
                  setIsDeletedOpen(true);
                }}
              >
                {tRestore("recentlyDeleted")}…
              </MenuItem>
            )}
          </Menu>
        </div>
        <LayoutSection
          {...sectionProps}
          title={layoutManager.supportsSharing ? personalTitle : undefined}
          expanded={personalExpanded}
          onToggleExpanded={togglePersonalExpanded}
          emptyText={t("noPersonalLayouts")}
          items={sortedLayouts?.personal}
        />
        {layoutManager.supportsSharing &&
          organizations?.map((org) => (
            <LayoutSection
              key={org.id}
              {...sectionProps}
              title={org.displayName}
              expanded={sharedExpanded}
              onToggleExpanded={toggleSharedExpanded}
              emptyText="No layouts yet. Share a layout to collaborate with others."
              items={sortedLayouts?.shared.filter((layout) => layout.organizationId === org.id)}
            />
          ))}
        {layoutManager.supportsSharing && !organizations && (
          <LayoutSection
            {...sectionProps}
            title="Organization"
            expanded={sharedExpanded}
            onToggleExpanded={toggleSharedExpanded}
            emptyText="Your organization doesn’t have any shared layouts yet. Share a layout to collaborate with others."
            items={sortedLayouts?.shared}
          />
        )}
      </Stack>
    </Stack>
  );
}
