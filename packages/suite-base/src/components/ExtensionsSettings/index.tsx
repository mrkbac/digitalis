// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ExtensionDetails } from "@digitalis/suite-base/components/ExtensionDetails";
import { useExtensionOperations } from "@digitalis/suite-base/components/ExtensionsSettings/hooks/useExtensionOperations";
import useExtensionSettings from "@digitalis/suite-base/components/ExtensionsSettings/hooks/useExtensionSettings";
import { FocusedExtension } from "@digitalis/suite-base/components/ExtensionsSettings/types";
import SearchBar from "@digitalis/suite-base/components/SearchBar/SearchBar";
import Stack from "@digitalis/suite-base/components/Stack";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { Alert, AlertTitle, Button, Typography } from "@digitalis/suite-base/ui";

import ExtensionList from "./components/ExtensionList/ExtensionList";
import { ProxyExtensionStatus } from "./components/ProxyExtensionStatus/ProxyExtensionStatus";
import { useDirectoryExtensions } from "./hooks/useDirectoryExtensions";
import classes from "./index.module.css";

export default function ExtensionsSettings(): React.ReactElement {
  const { t } = useTranslation("extensionsSettings");
  const { directoryLoader, directoryError, directoryBusy, updateDirectories } =
    useDirectoryExtensions();

  const operations = useExtensionOperations();
  const buttonSize = useNarrowWindow() ? "large" : "small";

  const [focusedExtension, setFocusedExtension] = useState<FocusedExtension | undefined>();

  const {
    setUndebouncedFilterText,
    marketplaceEntries,
    refreshMarketplaceEntries,
    undebouncedFilterText,
    installedGroups,
    availableEntries,
    debouncedFilterText,
  } = useExtensionSettings();

  const onClear = () => {
    setUndebouncedFilterText("");
  };

  const isEmpty = installedGroups.length === 0 && availableEntries.length === 0;

  if (focusedExtension != undefined) {
    return (
      <ExtensionDetails
        installed={focusedExtension.installed}
        extension={focusedExtension.entry}
        onClose={() => {
          setFocusedExtension(undefined);
        }}
      />
    );
  }

  return (
    <Stack gap={1}>
      <ProxyExtensionStatus />
      <Stack gap={1} paddingX={2}>
        <Stack
          direction="row"
          flexWrap="wrap"
          alignItems="center"
          justifyContent="space-between"
          gap={1}
        >
          <Typography component="h2" variant="h4">
            {t("digitalisExtensions")}
          </Typography>
          {directoryLoader && (
            <Stack direction="row" gap={1}>
              {(directoryLoader.directoryCount ?? 0) > 0 && (
                <Button
                  size={buttonSize}
                  className={classes.folderButton}
                  disabled={directoryBusy}
                  onClick={async () => {
                    await updateDirectories("reload");
                  }}
                >
                  {t("reloadExtensionFolders")}
                </Button>
              )}
              <Button
                size={buttonSize}
                className={classes.folderButton}
                variant="outlined"
                disabled={directoryBusy}
                title={t("extensionFolderHelp")}
                onClick={async () => {
                  await updateDirectories("select");
                }}
              >
                {t("loadExtensionFolder")}
              </Button>
            </Stack>
          )}
        </Stack>
        <Typography variant="body2" color="textSecondary">
          {t("digitalisExtensionsHelp")}
        </Typography>
        {directoryError && <Alert severity="error">{directoryError}</Alert>}
      </Stack>
      {marketplaceEntries.error && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" onClick={async () => await refreshMarketplaceEntries()}>
              Retry
            </Button>
          }
        >
          <AlertTitle>{t("failedToRetrieveMarketplaceExtensions")}</AlertTitle>
          {t("checkInternetConnection")}
        </Alert>
      )}
      <div className={classes.searchBarDiv}>
        <SearchBar
          data-testid="SearchBarComponent"
          id="extension-filter"
          placeholder={t("searchExtensions")}
          onChange={(event) => {
            setUndebouncedFilterText(event.target.value);
          }}
          value={undebouncedFilterText}
          showClearIcon={!!debouncedFilterText}
          onClear={onClear}
        />
      </div>
      {installedGroups.map(({ namespace, entries }) => (
        <ExtensionList
          key={namespace}
          title={namespace === "org" ? t("fromOrganization") : t("installed")}
          entries={entries}
          installed
          operations={operations}
          selectExtension={setFocusedExtension}
        />
      ))}
      {availableEntries.length > 0 && (
        <ExtensionList
          title={t("available")}
          entries={availableEntries}
          installed={false}
          operations={operations}
          selectExtension={setFocusedExtension}
        />
      )}
      {isEmpty && (debouncedFilterText !== "" || marketplaceEntries.value != undefined) && (
        <Typography variant="body2" color="textSecondary" className={classes.empty}>
          {debouncedFilterText !== "" ? t("noExtensionsFound") : t("noExtensionsAvailable")}
        </Typography>
      )}
    </Stack>
  );
}
