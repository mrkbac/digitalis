// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Alert, Button } from "@mui/material";
import { useCallback, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { useMountedState } from "@digitalis/hooks";
import { APP_BAR_HEIGHT } from "@digitalis/suite-base/components/AppBar/constants";
import { Dialog } from "@digitalis/suite-base/components/BackClosable";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { selectHasPlayer } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { SHEET_RADIUS } from "@digitalis/suite-base/components/PanelToolbar/constants";
import Stack from "@digitalis/suite-base/components/Stack";
import {
  WorkspaceContextStore,
  useWorkspaceStore,
} from "@digitalis/suite-base/context/Workspace/WorkspaceContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { SAMPLES_CATALOG_URL } from "@digitalis/suite-base/dataSources/constants";
import { useBackCloses } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { useSourcePick } from "@digitalis/suite-base/util/sourcePick";

import { CatalogUrlView } from "./CatalogUrlView";
import Start, { type StartHandle } from "./Start";

export type DataSourceDialogItem = "start" | "file" | "demo" | "remote";

const useStyles = makeStyles()((theme) => ({
  fullScreenPaper: {
    // The theme caps dialog height; a full-screen page should fill the window.
    maxHeight: "none",
  },
  // Keep the app bar visible above a full-screen page: it holds the window controls and is the
  // drag region of an installed app's title bar.
  belowAppBar: {
    top: APP_BAR_HEIGHT,
  },
  // Covers its container (the panels' area) instead of the window, beside the sidebars.
  contained: {
    position: "absolute",
  },
  backdrop: { backgroundColor: theme.palette.background.canvas },
  sheet: {
    border: 0,
    backgroundColor: theme.palette.background.default,
    backgroundImage: "none",
    borderRadius: SHEET_RADIUS,
    boxShadow: "none",
    [theme.breakpoints.down("sm")]: { borderRadius: 0 },
  },
}));

const selectDataSourceDialog = (store: WorkspaceContextStore) => store.dialogs.dataSource;

export function DataSourceDialog({
  startRef,
  container,
}: {
  startRef?: React.Ref<StartHandle>;
  /** Where the page goes: it covers this element, and focus may leave it (e.g. for the agent). */
  container?: HTMLElement;
}): React.JSX.Element {
  const { classes, cx } = useStyles();
  const { dialogActions } = useWorkspaceActions();
  const { item: activeView, catalogUrl } = useWorkspaceStore(selectDataSourceDialog);

  const isMounted = useMountedState();
  const { t } = useTranslation(["compare", "appBar"]);
  // Opened to pick a recording for something else (e.g. a comparison) rather than to open it
  const pickLabel = useSourcePick((state) => state.pick?.label);

  const onModalClose = useCallback(() => {
    dialogActions.dataSource.close();
  }, [dialogActions.dataSource]);
  // Escape (and Back in a narrow window) goes back to an open source or ends a pick. Without
  // either, the Open screen stays: the empty workspace is entered on purpose, from its footer
  // button.
  const hasSource = useMessagePipeline(selectHasPlayer);
  const onEscape = hasSource || pickLabel != undefined ? onModalClose : undefined;

  // Back from the sample catalog returns to the start view. Registered here, after the page's
  // own Dialog (a child, whose effects run first), so that Back closes the catalog first.
  const backToStart = useCallback(() => {
    dialogActions.dataSource.open("start");
  }, [dialogActions.dataSource]);
  useBackCloses({ open: activeView === "demo", onClose: backToStart });

  const prevActiveViewRef = useRef<DataSourceDialogItem | undefined>(undefined);
  useLayoutEffect(() => {
    if (activeView === prevActiveViewRef.current) {
      // Only run actions below when the active view actually changed
      return;
    }
    prevActiveViewRef.current = activeView;
    if (activeView === "file") {
      dialogActions.openFile
        .open()
        .catch((err: unknown) => {
          console.error(err);
        })
        .finally(() => {
          // set the view back to start so the user can click to open file again
          if (isMounted()) {
            dialogActions.dataSource.open("start");
          }
        });
    }
  }, [activeView, dialogActions, isMounted]);

  return (
    <Dialog
      data-testid="DataSourceDialog"
      open
      onClose={onEscape}
      fullWidth
      fullScreen
      className={container ? classes.contained : classes.belowAppBar}
      container={container}
      disableEnforceFocus={container != undefined}
      disableScrollLock={container != undefined}
      // Beside the sidebars it isn't modal: the agent next to it must stay reachable.
      aria-modal={container == undefined}
      maxWidth="lg"
      slotProps={{
        backdrop: {
          className: cx(classes.backdrop, container ? classes.contained : classes.belowAppBar),
        },
        paper: {
          "aria-label": t("startScreen", { ns: "appBar" }),
          square: false,
          elevation: 4,
          className: cx(classes.fullScreenPaper, classes.sheet),
        },
      }}
    >
      {/* The full-page start screen is left by opening something (or Escape), not a close button. */}
      <Stack flexGrow={1} fullHeight justifyContent="space-between" overflow="hidden">
        {pickLabel != undefined && (
          <Alert
            severity="info"
            square
            action={
              <Button color="inherit" size="small" onClick={onModalClose}>
                {t("pickCancel")}
              </Button>
            }
          >
            {t("pickBanner", { label: pickLabel })}
          </Alert>
        )}
        {activeView === "demo" ? (
          <CatalogUrlView
            url={catalogUrl ?? SAMPLES_CATALOG_URL}
            onBack={backToStart}
            onOpened={onModalClose}
          />
        ) : (
          <Start ref={startRef} />
        )}
      </Stack>
    </Dialog>
  );
}
