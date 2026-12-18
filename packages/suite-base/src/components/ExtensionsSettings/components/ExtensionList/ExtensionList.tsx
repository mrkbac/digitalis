// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0
import {
  Button,
  Checkbox,
  List,
  ListItem,
  ListItemButton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TablePagination,
  TableRow,
  TableSortLabel,
  Typography,
} from "@mui/material";
import {
  RowSelectionState,
  createColumnHelper,
  createPaginatedRowModel,
  createSortedRowModel,
  flexRender,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_text,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useSnackbar } from "notistack";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { Immutable } from "@digitalis/suite";
import { ExtensionActionButton } from "@digitalis/suite-base/components/ExtensionsSettings/components/ExtensionActionButton/ExtensionActionButton";
import {
  ExtensionListProps,
  initialPagination,
} from "@digitalis/suite-base/components/ExtensionsSettings/components/ExtensionList/types";
import { generatePlaceholderList } from "@digitalis/suite-base/components/ExtensionsSettings/components/ExtensionList/utils";
import { useExtensionOperations } from "@digitalis/suite-base/components/ExtensionsSettings/hooks/useExtensionOperations";
import {
  ExtensionActionsLabel,
  ExtensionOperationStatusLabel,
} from "@digitalis/suite-base/components/ExtensionsSettings/types";
import Stack from "@digitalis/suite-base/components/Stack";
import { useExtensionCatalog } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import { ExtensionMarketplaceDetail } from "@digitalis/suite-base/context/ExtensionMarketplaceContext";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { canInstallExtension } from "@digitalis/suite-base/util/canInstallExtension";
import isDesktopApp from "@digitalis/suite-base/util/isDesktopApp";

const features = tableFeatures({
  rowSortingFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, text: sortFn_text },
});

const columnHelper = createColumnHelper<typeof features, Immutable<ExtensionMarketplaceDetail>>();

const CHECKBOX_COLUMN_WIDTH = 48;
// Relative column weights, turned into percentages of the visible columns.
const COLUMN_WEIGHTS: Record<string, number> = {
  name: 20,
  version: 10,
  publisher: 15,
  description: 35,
  actions: 20,
};

const useStyles = makeStyles()((theme) => ({
  selectedCount: { alignSelf: "center", paddingBlock: theme.spacing(1) },
  table: {
    tableLayout: "fixed",
    "& td, & th": {
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    },
  },
  row: {
    cursor: "pointer",
  },
  // Phone: one entry per row, every field on its own line, nothing cut off
  narrowItem: { display: "block" },
  narrowEntry: {
    flexDirection: "column",
    alignItems: "stretch",
    gap: theme.spacing(0.25),
    paddingBlock: theme.spacing(1.5),
    overflowWrap: "anywhere",
  },
  narrowAction: {
    paddingInline: theme.spacing(2),
    paddingBottom: theme.spacing(1.5),
    "&:empty": { display: "none" },
  },
}));

export default function ExtensionList({
  namespace,
  entries,
  filterText,
  selectExtension,
}: Readonly<ExtensionListProps>): React.JSX.Element {
  const { t } = useTranslation("extensionsSettings");
  const { classes } = useStyles();
  const narrow = useNarrowWindow();
  const installedExtensions = useExtensionCatalog((state) => state.installedExtensions);
  const uninstallExtension = useExtensionCatalog((state) => state.uninstallExtension);
  const { enqueueSnackbar } = useSnackbar();
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [isBulkOperating, setIsBulkOperating] = useState(false);

  const { handleInstall, handleUninstall, operationStatus, isOperating } = useExtensionOperations();
  const isExtensionInstalled = useCallback(
    (id: string) =>
      installedExtensions?.some(
        (installed) => installed.id === id && installed.namespace === namespace,
      ) ?? false,
    [installedExtensions, namespace],
  );

  // Only count rows still in the list (a filter change can hide selected rows)
  const selectedExtensions = entries.filter((entry) => rowSelection[entry.id] === true);

  const handleBulkUninstall = useCallback(async () => {
    const extensionsToUninstall = selectedExtensions.filter((ext) => isExtensionInstalled(ext.id));

    if (extensionsToUninstall.length === 0) {
      enqueueSnackbar("No installed extensions to uninstall from selection", {
        variant: "info",
      });
      return;
    }

    setIsBulkOperating(true);

    let successCount = 0;
    let failCount = 0;

    for (const extension of extensionsToUninstall) {
      try {
        await uninstallExtension(extension.namespace ?? "local", extension.id);
        successCount++;
      } catch (error) {
        console.error("Failed to uninstall extension:", error);
        failCount++;
      }
    }

    if (successCount > 0) {
      enqueueSnackbar(`${successCount} extension(s) uninstalled successfully`, {
        variant: "success",
      });
    }
    if (failCount > 0) {
      enqueueSnackbar(`${failCount} extension(s) failed to uninstall`, {
        variant: "error",
      });
    }

    setIsBulkOperating(false);
    setRowSelection({});
  }, [enqueueSnackbar, isExtensionInstalled, selectedExtensions, uninstallExtension]);

  // Rendered inline, not as a column `cell`: flexRender mounts `cell` as a component, so a new
  // closure (on every catalog or operation change) would remount the button and drop a click
  // that lands mid-update.
  const renderActions = (extension: ExtensionMarketplaceDetail, size?: "large") => {
    const installed = isExtensionInstalled(extension.id);
    return (
      <ExtensionActionButton
        extension={extension}
        installed={installed}
        onAction={installed ? handleUninstall : handleInstall}
        isOperating={isOperating(extension.id)}
        operationStatus={operationStatus}
        size={size}
      />
    );
  };

  const openDetails = (extension: ExtensionMarketplaceDetail) => {
    const isInstalled =
      installedExtensions?.some(
        (installed) => installed.id === extension.id && installed.namespace === extension.namespace,
      ) ?? false;
    selectExtension({ installed: isInstalled, entry: extension });
  };

  const showActions = isDesktopApp() || !entries.some((entry) => canInstallExtension(entry));
  const columns = useMemo(() => {
    const all = columnHelper.columns([
      columnHelper.accessor("name", { header: "Name" }),
      columnHelper.accessor("version", { header: "Version" }),
      columnHelper.accessor("publisher", { header: "Publisher" }),
      columnHelper.accessor("description", { header: "Description" }),
      columnHelper.display({ id: "actions", header: "Actions" }),
    ]);
    return showActions ? all : all.filter((column) => column.id !== "actions");
  }, [showActions]);

  const table = useTable({
    features,
    columns,
    data: entries,
    getRowId: (row) => row.id,
    initialState: { pagination: initialPagination },
    state: { rowSelection },
    onRowSelectionChange: setRowSelection,
  });

  const pagination = (
    <TablePagination
      component="div"
      count={entries.length}
      page={table.state.pagination.pageIndex}
      rowsPerPage={table.state.pagination.pageSize}
      // The page-size picker pushes the page arrows off a phone's width
      rowsPerPageOptions={narrow ? [] : [5, 10, 20]}
      onPageChange={(_event, page) => {
        table.setPageIndex(page);
      }}
      onRowsPerPageChange={(event) => {
        table.setPageSize(Number(event.target.value));
      }}
    />
  );

  const renderComponent = () => {
    if (entries.length === 0 && filterText) {
      return generatePlaceholderList(t("noExtensionsFound"));
    } else if (entries.length === 0) {
      return generatePlaceholderList(t("noExtensionsAvailable"));
    }

    const selectedInstalled = selectedExtensions.filter((ext) => isExtensionInstalled(ext.id));

    if (narrow) {
      // No bulk selection on a phone: a checkbox column is what squeezed the fields to nothing
      return (
        <div>
          <List disablePadding data-testid="extension-list-narrow">
            {table.getRowModel().rows.map((row) => {
              const extension = row.original as ExtensionMarketplaceDetail;
              return (
                <ListItem key={row.id} disablePadding divider className={classes.narrowItem}>
                  <ListItemButton
                    className={classes.narrowEntry}
                    data-testid="extension-list-entry"
                    onClick={() => {
                      openDetails(extension);
                    }}
                  >
                    <Typography variant="subtitle1" style={{ fontWeight: 500 }}>
                      {extension.name}
                    </Typography>
                    {extension.version && (
                      <Typography variant="body2" color="textSecondary">
                        v{extension.version}
                      </Typography>
                    )}
                    {extension.publisher && (
                      <Typography variant="body2" color="textSecondary">
                        {extension.publisher}
                      </Typography>
                    )}
                    {extension.description && (
                      <Typography variant="body2">{extension.description}</Typography>
                    )}
                  </ListItemButton>
                  <div className={classes.narrowAction}>
                    {showActions && renderActions(extension, "large")}
                  </div>
                </ListItem>
              );
            })}
          </List>
          {pagination}
        </div>
      );
    }

    return (
      <Stack gap={1}>
        <Stack direction="row" gap={1} paddingX={2}>
          <Typography
            variant="body2"
            style={{
              visibility: selectedInstalled.length > 0 ? "visible" : "hidden",
            }}
            color="textSecondary"
            className={classes.selectedCount}
          >
            {selectedExtensions.length} selected
          </Typography>
          {selectedInstalled.length > 0 && (
            <Button
              size="small"
              color="inherit"
              variant="outlined"
              onClick={handleBulkUninstall}
              disabled={isBulkOperating}
            >
              {isBulkOperating
                ? ExtensionOperationStatusLabel.UNINSTALLING
                : `${ExtensionActionsLabel.UNINSTALL} ${selectedInstalled.length}`}
            </Button>
          )}
        </Stack>
        <div>
          <Table className={classes.table}>
            <TableHead>
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow key={headerGroup.id}>
                  <TableCell padding="checkbox" style={{ width: CHECKBOX_COLUMN_WIDTH }}>
                    <Checkbox
                      size="small"
                      checked={table.getIsAllRowsSelected()}
                      indeterminate={table.getIsSomeRowsSelected()}
                      onChange={table.getToggleAllRowsSelectedHandler()}
                      slotProps={{ input: { "aria-label": "Select all rows" } }}
                    />
                  </TableCell>
                  {headerGroup.headers.map((header, _index, headers) => {
                    const totalWeight = headers.reduce(
                      (sum, { column }) => sum + (COLUMN_WEIGHTS[column.id] ?? 0),
                      0,
                    );
                    const sorted = header.column.getIsSorted();
                    return (
                      <TableCell
                        key={header.id}
                        style={{
                          width: `${((COLUMN_WEIGHTS[header.column.id] ?? 0) / totalWeight) * 100}%`,
                        }}
                        sortDirection={sorted === false ? false : sorted}
                      >
                        {header.column.getCanSort() ? (
                          <TableSortLabel
                            active={sorted !== false}
                            direction={sorted === false ? "asc" : sorted}
                            onClick={header.column.getToggleSortingHandler()}
                          >
                            {flexRender(header.column.columnDef.header, header.getContext())}
                          </TableSortLabel>
                        ) : (
                          flexRender(header.column.columnDef.header, header.getContext())
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableHead>
            <TableBody>
              {table.getRowModel().rows.map((row) => (
                <TableRow
                  key={row.id}
                  hover
                  selected={row.getIsSelected()}
                  className={classes.row}
                  data-testid="extension-list-entry"
                  onClick={() => {
                    openDetails(row.original);
                  }}
                >
                  <TableCell
                    padding="checkbox"
                    onClick={(event) => {
                      event.stopPropagation();
                    }}
                  >
                    <Checkbox
                      size="small"
                      checked={row.getIsSelected()}
                      onChange={row.getToggleSelectedHandler()}
                      slotProps={{ input: { "aria-label": "Select row" } }}
                    />
                  </TableCell>
                  {row.getAllCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {cell.column.id === "actions"
                        ? renderActions(row.original as ExtensionMarketplaceDetail)
                        : flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {pagination}
        </div>
      </Stack>
    );
  };

  return (
    <Stack key={namespace} gap={1} paddingBottom={2}>
      <Stack paddingY={0} paddingX={2}>
        <Typography component="div" variant="overline" color="textSecondary">
          {namespace}
        </Typography>
      </Stack>
      {renderComponent()}
    </Stack>
  );
}
