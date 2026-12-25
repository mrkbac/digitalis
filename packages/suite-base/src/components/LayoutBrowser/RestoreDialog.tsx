// SPDX-License-Identifier: MPL-2.0

import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import {
  Alert,
  Button,
  CircularProgress,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  List,
  ListItem,
  ListItemText,
  Typography,
} from "@mui/material";
import { useSnackbar } from "notistack";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAsync } from "@digitalis/hooks";
import Logger from "@digitalis/log";
import {
  DeletedLayout,
  LayoutVersion,
  OrganizationLayoutStorage,
} from "@digitalis/suite-base/api/organization/OrganizationLayoutStorage";
import { Dialog } from "@digitalis/suite-base/components/BackClosable";
import Stack from "@digitalis/suite-base/components/Stack";
import { useLayoutManager } from "@digitalis/suite-base/context/LayoutManagerContext";
import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";
import { Layout } from "@digitalis/suite-base/services/ILayoutStorage";
import { toError } from "@digitalis/suite-base/util/toError";

const log = Logger.getLogger(__filename);

type Row = {
  key: string;
  name: string;
  details: string;
  /** Resolves with whether the restored layout is on this device yet. */
  restore: () => Promise<boolean>;
  /** Undefined if the server can't erase it. */
  erase?: { title: string; prompt: string; done: string; run: () => Promise<void> };
};

function useFormatDate(): (date: string) => string {
  const { i18n } = useTranslation();
  return (date) =>
    new Date(date).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" });
}

/** Lists what can be restored or erased. Closes once something was restored. */
function RestoreDialog({
  title,
  hint,
  emptyText,
  canRestore = true,
  load,
  onClose,
}: {
  title: string;
  hint?: string;
  emptyText: string;
  canRestore?: boolean;
  load: () => Promise<Row[]>;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("layoutRestore");
  const { enqueueSnackbar } = useSnackbar();
  // Once per opened dialog: a list that changes under the pointer invites a wrong click.
  const [loadOnce] = useState(() => load);
  const rows = useAsync(loadOnce, [loadOnce]);
  const [erased, setErased] = useState<ReadonlySet<string>>(new Set());
  const visibleRows = rows.value?.filter(({ key }) => !erased.has(key));
  const [isBusy, setIsBusy] = useState(false);
  const [confirm, confirmModal] = useConfirm();

  const erase = async (
    key: string,
    { title: question, prompt, done, run }: Required<Row>["erase"],
  ) => {
    const answer = await confirm({ title: question, prompt, ok: t("erase"), variant: "danger" });
    if (answer !== "ok") {
      return;
    }
    setIsBusy(true);
    try {
      await run();
      setErased((previous) => new Set(previous).add(key));
      enqueueSnackbar(done, { variant: "success" });
    } catch (error) {
      log.error(error);
      enqueueSnackbar(toError(error).message, { variant: "error" });
    }
    setIsBusy(false);
  };

  const restore = async (row: Row) => {
    setIsBusy(true);
    try {
      const isHere = await row.restore();
      if (isHere) {
        enqueueSnackbar(t("restored", { name: row.name }), { variant: "success" });
      } else {
        enqueueSnackbar(t("restoredOnServer", { name: row.name }), { variant: "warning" });
      }
      onClose();
    } catch (error) {
      log.error(error);
      enqueueSnackbar(toError(error).message, { variant: "error" });
      setIsBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      // Portaled, but React still bubbles its events to the layout row that opened it.
      onKeyDown={(event) => {
        event.stopPropagation();
      }}
    >
      {confirmModal}
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        {rows.loading && (
          <Stack alignItems="center" padding={2}>
            <CircularProgress size={24} />
          </Stack>
        )}
        {rows.error && (
          <Alert severity="error">{t("failed", { message: rows.error.message })}</Alert>
        )}
        {visibleRows?.length === 0 && <Typography color="text.secondary">{emptyText}</Typography>}
        {visibleRows != undefined && visibleRows.length > 0 && (
          <>
            {hint != undefined && (
              <Typography variant="body2" color="text.secondary">
                {hint}
              </Typography>
            )}
            <List dense disablePadding>
              {visibleRows.map(({ erase: eraseRow, ...row }) => (
                <ListItem key={row.key} disableGutters divider data-testid="restore-row">
                  <ListItemText
                    primary={row.name}
                    secondary={row.details}
                    slotProps={{ primary: { noWrap: true } }}
                  />
                  <Button
                    size="small"
                    color="inherit"
                    disabled={isBusy || !canRestore}
                    onClick={() => {
                      void restore(row);
                    }}
                  >
                    {t("restore")}
                  </Button>
                  {eraseRow && (
                    <IconButton
                      size="small"
                      title={t("erase")}
                      aria-label={t("erase")}
                      disabled={isBusy}
                      onClick={() => {
                        void erase(row.key, eraseRow);
                      }}
                    >
                      <DeleteOutlinedIcon fontSize="small" />
                    </IconButton>
                  )}
                </ListItem>
              ))}
            </List>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button variant="outlined" color="inherit" onClick={onClose}>
          {t("close")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function RecentlyDeletedDialog({
  storage,
  onClose,
}: {
  storage: OrganizationLayoutStorage;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("layoutRestore");
  const layoutManager = useLayoutManager();
  const formatDate = useFormatDate();

  const restore = async (deleted: DeletedLayout): Promise<boolean> => {
    await storage.restoreDeletedLayout(deleted);
    // The first sync may be one that was already running and listed the layouts before.
    for (let attempt = 0; attempt < 2; attempt++) {
      await layoutManager.syncWithRemote(new AbortController().signal).catch((error: unknown) => {
        // The layout is restored on the server. The layout list shows why the sync failed.
        log.error(error);
      });
      // Not getLayout: it also finds a layout that is only on the server.
      const local = (await layoutManager.getLayouts()).find(({ id }) => id === deleted.id);
      if (local && local.syncInfo?.status !== "remotely-deleted") {
        return true;
      }
    }
    return false;
  };

  const load = async (): Promise<Row[]> => {
    const layouts = await storage.getDeletedLayouts();
    const hasOrganizations = layouts.some((layout) => layout.organizationName != undefined);
    return layouts.map((layout) => {
      const when = formatDate(layout.deletedAt);
      const place = layout.organizationName ?? t("personal");
      return {
        key: layout.id,
        name: layout.name,
        details: hasOrganizations
          ? t("deletedIn", { place, when, who: layout.deletedBy })
          : t("deletedBy", { when, who: layout.deletedBy }),
        restore: async () => await restore(layout),
        erase: storage.canDeleteHistory
          ? {
              title: t("eraseTitle", { name: layout.name }),
              prompt: t("eraseLayout"),
              done: t("erased", { name: layout.name }),
              run: async () => {
                if (!(await storage.eraseDeletedLayout(layout))) {
                  throw new Error(t("notErased", { name: layout.name }));
                }
              },
            }
          : undefined,
      };
    });
  };

  return (
    <RestoreDialog
      title={t("recentlyDeleted")}
      emptyText={t("noDeleted", { count: storage.historyDays })}
      load={load}
      onClose={onClose}
    />
  );
}

export function OlderVersionsDialog({
  layout,
  storage,
  onClose,
}: {
  layout: Layout;
  storage: OrganizationLayoutStorage;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("layoutRestore");
  const layoutManager = useLayoutManager();
  const formatDate = useFormatDate();

  const hasUnsavedChanges = layout.working != undefined;

  const restore = async (version: LayoutVersion) => {
    const { data, untrusted } = await storage.getLayoutVersion(layout.id, version.id);
    await layoutManager.restoreVersion({ id: layout.id, data, untrusted });
  };

  const load = async (): Promise<Row[]> =>
    (await storage.getLayoutVersions(layout.id)).map((version) => {
      const when = formatDate(version.savedAt);
      return {
        key: version.id,
        name: when,
        details:
          version.name === layout.name
            ? t("savedBy", { who: version.savedBy })
            : t("savedNamed", { who: version.savedBy, name: version.name }),
        restore: async () => {
          await restore(version);
          return true;
        },
        erase: storage.canDeleteHistory
          ? {
              title: t("eraseVersionTitle", { when }),
              prompt: t("eraseVersion"),
              done: t("erasedVersion", { when }),
              run: async () => {
                await storage.eraseLayoutVersion(layout.id, version.id);
              },
            }
          : undefined,
      };
    });

  return (
    <RestoreDialog
      title={t("olderVersionsOf", { name: layout.name })}
      hint={hasUnsavedChanges ? t("saveOrRevertFirst") : t("current")}
      canRestore={!hasUnsavedChanges}
      emptyText={t("noVersions", { count: storage.historyDays })}
      load={load}
      onClose={onClose}
    />
  );
}
