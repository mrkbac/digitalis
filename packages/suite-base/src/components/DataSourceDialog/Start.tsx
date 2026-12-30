// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { useEffect, useEffectEvent, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAgentStatus } from "@digitalis/suite-base/components/AgentChat/agentStatus";
import Catalog from "@digitalis/suite-base/components/Catalog/Catalog";
import {
  RecordingThumbnail,
  recordingCaption,
} from "@digitalis/suite-base/components/Catalog/RecordingThumbnail";
import {
  DEFAULT_CATALOG_SORT,
  filterRecordings,
  sortRecordings,
} from "@digitalis/suite-base/components/Catalog/search";
import { CatalogRecording } from "@digitalis/suite-base/components/Catalog/types";
import { useCatalogFolder } from "@digitalis/suite-base/components/Catalog/useCatalogFolder";
import { InstallOffer } from "@digitalis/suite-base/components/DataSourceDialog/InstallOffer";
import {
  OpenUrlInput,
  START_ADDRESS_INPUT_ID,
} from "@digitalis/suite-base/components/DataSourceDialog/OpenUrlInput";
import {
  DEFAULT_CATALOG,
  SavedCatalogs,
  useSavedCatalogs,
} from "@digitalis/suite-base/components/DataSourceDialog/SavedCatalogs";
import { StartCards } from "@digitalis/suite-base/components/DataSourceDialog/StartCards";
import classes from "@digitalis/suite-base/components/DataSourceDialog/index.module.css";
import { LiveRecordingsList } from "@digitalis/suite-base/components/LiveRecordingsList";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { selectHasPlayer } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { usePanelGuideStore } from "@digitalis/suite-base/components/PanelDocs/PanelGuide";
import { RecentSourceLabel } from "@digitalis/suite-base/components/RecentSourceLabel";
import Stack from "@digitalis/suite-base/components/Stack";
import { LOCAL_STORAGE_START_HAS_FOLDER } from "@digitalis/suite-base/constants/browserStorageKeys";
import {
  RecentSource,
  usePlayerSelection,
} from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import {
  Button,
  CircularProgress,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@digitalis/suite-base/ui";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { RECENTS_PREVIEW_COUNT, splitRecentTitle } from "@digitalis/suite-base/util/recentSources";
import { offer, REOPEN_LAST_FILE_KEY } from "@digitalis/suite-base/util/reopenFiles";
import { takeEarlyClick } from "@digitalis/suite-base/util/startScreen";
import { iconSize } from "@digitalis/theme";
import { CloseIcon, PinIcon, SparklesIcon } from "@digitalis/theme/src/icons";

export type StartHandle = { focusAddress: () => void };

type View = "all" | "catalog" | "recent" | "recordings" | "live";
type Kind = "all" | "file" | "remote" | "live";

function recentKind(recent: RecentSource): Exclude<Kind, "all"> {
  if (recent.type === "file") {
    return "file";
  }
  return recent.sourceId === "remote-file" ? "remote" : "live";
}

/** Local file recents carry the file name as title, as do catalog recordings. */
function catalogMatch(
  recent: RecentSource,
  catalogByName: ReadonlyMap<string, CatalogRecording>,
): CatalogRecording | undefined {
  return recent.type === "file" ? catalogByName.get(recent.title) : undefined;
}

/** After this long opening a recent, it says so and offers another try. */
const RECENT_SLOW_MS = 8000;

/** The page waits this long for the stored recents and folder: a detached drive never answers. */
const MAX_RESTORE_MS = 1000;

/**
 * The start page: open anything (URL, files, folder), and search recent sources and the
 * recordings of a local folder in one place.
 */
export default function Start({ ref }: { ref?: React.Ref<StartHandle> }): React.JSX.Element {
  const {
    availableSources,
    recentSources,
    recentsLoaded = true,
    selectRecent,
    removeRecent,
    togglePinRecent,
    clearRecents,
  } = usePlayerSelection();
  const hasPlayer = useMessagePipeline(selectHasPlayer);
  const { t } = useTranslation("openDialog");
  const { timeZone } = useAppTimeFormat();
  const { dialogActions, sidebarActions } = useWorkspaceActions();
  const folder = useCatalogFolder();
  const narrow = useNarrowWindow();

  const [query, setQuery] = useState("");

  const resumeEarlyClick = useEffectEvent(() => {
    const button = takeEarlyClick();
    // Browsers open the file picker only within a few seconds after a click (older ones can't tell)
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    const canPickFiles = navigator.userActivation?.isActive ?? true;
    if (button?.textContent === t("openLocalFiles") && !canPickFiles) {
      offer(
        t("startReady"),
        t("chooseFile"),
        () => {
          dialogActions.dataSource.open("file");
        },
        REOPEN_LAST_FILE_KEY,
      );
    } else {
      button?.click();
    }
  });
  useEffect(() => {
    resumeEarlyClick();
  }, []);

  // The recent being opened. Over a slow network (a VPN still connecting) that can take a while:
  // a spinner, then a hint. Another tap starts it over; the selection it replaces is dropped.
  const [opening, setOpening] = useState<{ id: string; slow: boolean }>();
  const openingSeq = useRef(0);
  useEffect(
    () => () => {
      openingSeq.current++; // unmounted: a pending open's timer and result do nothing
    },
    [],
  );
  const openRecent = (id: string) => {
    const seq = ++openingSeq.current;
    setOpening({ id, slow: false });
    const timer = setTimeout(() => {
      if (seq === openingSeq.current) {
        setOpening({ id, slow: true });
      }
    }, RECENT_SLOW_MS);
    void selectRecent(id).finally(() => {
      clearTimeout(timer);
      if (seq === openingSeq.current) {
        setOpening(undefined);
      }
    });
  };
  const [view, setView] = useState<View>("all");
  const [catalogSort, setCatalogSort] = useState(DEFAULT_CATALOG_SORT);
  useImperativeHandle(
    ref,
    () => ({
      focusAddress() {
        if (view === "live") {
          setView("all");
        } else {
          document.getElementById(START_ADDRESS_INPUT_ID)?.focus();
        }
      },
    }),
    [view],
  );
  const [kindFilter, setKind] = useState<Kind>("all");
  // The kind filter belongs to the Recent tab; All shows every kind.
  const kind = view === "recent" ? kindFilter : "all";
  const [sources, setSources] = useSavedCatalogs();
  const [selectedCatalog, setSelectedCatalog] = useState(
    () => sources.find((source) => source.hidden !== true)?.id ?? "",
  );
  const [visitedCatalogs, setVisitedCatalogs] = useState<ReadonlySet<string>>(() => new Set());
  const selectCatalog = (id: string) => {
    setSelectedCatalog(id);
    setVisitedCatalogs((previous) => new Set([...previous, id]));
    setQuery("");
  };
  const openCatalog = (url: string) => {
    const existing = sources.find((source) => source.kind === "remote" && source.url === url);
    const id = existing?.id ?? randomUUID();
    setSources((previous) =>
      existing
        ? previous.map((source) => (source.id === id ? { ...source, hidden: false } : source))
        : [...previous, { id, kind: "remote", url }],
    );
    selectCatalog(id);
    setView("catalog");
  };

  const catalogByName = useMemo(
    // Recents keep only the file name, so the first recording wins when names repeat
    () => new Map(folder.recordings.map((r) => [r.name, r])),
    [folder.recordings],
  );

  const lastOpenedByName = useMemo(
    () =>
      new Map(
        recentSources.flatMap((recent) =>
          recent.type === "file" && recent.lastOpened != undefined
            ? [[recent.title, recent.lastOpened] as const]
            : [],
        ),
      ),
    [recentSources],
  );

  // Search recents with the catalog's query language; a recent that is in the catalog matches
  // on its topics, duration and so on too.
  const filteredRecents = useMemo(() => {
    if (view !== "all" && view !== "recent") {
      return [];
    }
    const byKind = recentSources.filter((recent) => kind === "all" || recentKind(recent) === kind);
    if (query.trim() === "") {
      return byKind;
    }
    const asRecordings = byKind.map((recent): CatalogRecording => ({
      ...catalogMatch(recent, catalogByName),
      id: recent.id,
      name: recent.name ?? splitRecentTitle(recent.title).primary,
      source: { type: "remote-file", url: recent.title },
    }));
    const matches = new Set(filterRecordings(asRecordings, query, timeZone).map((r) => r.id));
    return byKind.filter((recent) => matches.has(recent.id));
  }, [recentSources, kind, query, catalogByName, view, timeZone]);

  // The title and the large box stay for every view, until an opened folder needs the room.
  // The last start tells which of the two it will be, so that the page doesn't jump.
  const [expectsFolder] = useState(
    () => localStorage.getItem(LOCAL_STORAGE_START_HAS_FOLDER) != undefined,
  );
  const [hasWaited, setHasWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setHasWaited(true);
    }, MAX_RESTORE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  const isRestoring = folder.isRestoring && !hasWaited;
  const hasFolder = folder.name != undefined;
  useEffect(() => {
    if (hasFolder) {
      localStorage.setItem(LOCAL_STORAGE_START_HAS_FOLDER, "true");
    } else if (!folder.isRestoring) {
      localStorage.removeItem(LOCAL_STORAGE_START_HAS_FOLDER);
    }
  }, [hasFolder, folder.isRestoring]);
  const isWelcome = !hasFolder && !(expectsFolder && isRestoring);
  const showCards = isWelcome && view === "all";

  // On a phone the other views leave the whole page to their list, except for the way back to an
  // open source.
  const showExtras = !narrow || view === "all" || hasPlayer;

  const searching = query.trim() !== "" || kind !== "all";
  const visibleRecents =
    view === "recent" || searching
      ? filteredRecents
      : filteredRecents.slice(0, RECENTS_PREVIEW_COUNT);
  const showRecents =
    (view === "all" || view === "recent") &&
    (filteredRecents.length > 0 || (searching && recentSources.length > 0));
  // The folder prompt would fill a narrow window (a phone has no folders of recordings anyway).
  const showOverview =
    view === "all" &&
    // What stands above it first, or the list moves down
    (recentsLoaded || hasWaited) &&
    !isRestoring &&
    sources.find((source) => source.id === DEFAULT_CATALOG)?.hidden !== true &&
    !(narrow && folder.name == undefined);

  // Enter in the search box opens the first recent listed, else the first catalog row as sorted.
  const topRecent = showRecents && query.trim() !== "" ? visibleRecents[0] : undefined;
  const topRecording =
    !topRecent && showOverview && query.trim() !== ""
      ? sortRecordings(filterRecordings(folder.recordings, query, timeZone), catalogSort)[0]
      : undefined;
  const topMatch = topRecent
    ? (topRecent.name ?? splitRecentTitle(topRecent.title).primary)
    : topRecording?.name;
  const openTopMatch = () => {
    if (topRecent) {
      openRecent(topRecent.id);
    } else if (topRecording) {
      void folder.open(topRecording);
    }
  };

  const liveSections =
    view === "live"
      ? availableSources.flatMap(({ id, LiveDevices }) =>
          LiveDevices ? [<LiveDevices key={id} query={query} />] : [],
        )
      : [];

  return (
    <Stack className={cx(classes.page, isWelcome && classes.welcome)}>
      {isWelcome && (
        <Typography
          variant="h1"
          component="h1"
          className={narrow ? "ui-visuallyHidden" : classes.hero}
        >
          {t("startTitle")}
        </Typography>
      )}
      {view === "live" ? (
        <TextField
          type="search"
          size="small"
          className={classes.liveSearch}
          placeholder={t("searchLiveDevices")}
          slotProps={{ htmlInput: { "aria-label": t("searchLiveDevices") } }}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
      ) : (
        <OpenUrlInput
          value={query}
          onChange={setQuery}
          topMatch={topMatch}
          onOpenTopMatch={openTopMatch}
          onOpenCatalog={openCatalog}
          isLarge={isWelcome}
        />
      )}

      {/* What to show on the left; the controls for that view on the right. */}
      <div className={classes.tabRow}>
        <ToggleButtonGroup
          size="small"
          value={view}
          onChange={(_event, value: View | null) => {
            if (value) {
              setView(value);
            }
          }}
          aria-label={t("view")}
        >
          <ToggleButton value="all">{t("tabAll")}</ToggleButton>
          <ToggleButton value="catalog">{t("tabCatalog")}</ToggleButton>
          <ToggleButton value="recent">{t("tabRecent")}</ToggleButton>
          <ToggleButton value="recordings">{t("tabRecordings")}</ToggleButton>
          <ToggleButton value="live">{t("tabLive")}</ToggleButton>
        </ToggleButtonGroup>
        <div className={classes.spacer} />
        {view === "recent" && (
          <ToggleButtonGroup
            size="small"
            value={kind}
            onChange={(_event, value: Kind | null) => {
              setKind(value ?? "all");
            }}
            aria-label={t("sourceKind")}
          >
            <ToggleButton value="all">{t("kindAll")}</ToggleButton>
            <ToggleButton value="file">{t("kindFile")}</ToggleButton>
            <ToggleButton value="remote">{t("kindRemote")}</ToggleButton>
            <ToggleButton value="live">{t("kindLive")}</ToggleButton>
          </ToggleButtonGroup>
        )}
        {view !== "recent" && (
          <Tooltip title={t("askAgentHint")} describeChild>
            <Button
              size="small"
              aria-label={t("askAgent")}
              startIcon={<SparklesIcon fontSize="small" />}
              onClick={() => {
                sidebarActions.right.selectItem("agent");
                // A search typed here is the question; else just focus the agent's input.
                const typed = query.trim();
                useAgentStatus.setState((state) =>
                  typed === ""
                    ? { focusRequest: state.focusRequest + 1 }
                    : { draft: typed, focusRequest: state.focusRequest + 1 },
                );
              }}
            >
              {/* Next to the tabs, a phone has room for the icon only */}
              <span className={classes.askAgentLabel}>{t("askAgent")}</span>
            </Button>
          </Tooltip>
        )}
      </div>

      {/* Stays while typing, so that the results do not jump */}
      {showCards && <StartCards />}

      {view === "recent" && recentSources.length === 0 && (
        <Typography variant="body2" color="textSecondary">
          {t("noRecents")}
        </Typography>
      )}

      {showRecents && (
        <Stack gap={0.5} className={view === "recent" ? classes.recentsFull : classes.recents}>
          <Stack direction="row" alignItems="center" gap={1}>
            <Typography variant="subtitle2" style={{ flex: "auto" }}>
              {t("recentDataSources")}
            </Typography>
            {recentSources.some((recent) => recent.pinned !== true) && (
              <Button size="small" color="inherit" onClick={clearRecents}>
                {t("clearRecents")}
              </Button>
            )}
          </Stack>
          {filteredRecents.length === 0 && (
            <Typography variant="body2" color="textSecondary">
              {t("noRecentMatches")}
            </Typography>
          )}
          <List disablePadding dense className={classes.recentList}>
            {visibleRecents.map((recent) => {
              const pinned = recent.pinned === true;
              const match = catalogMatch(recent, catalogByName);
              // A recent the catalog knows reads like a catalog row: start, duration and size.
              const summary = [
                match ? recordingCaption(match, timeZone) : "",
                match?.topics ? t("topicCount", { count: match.topics.length }) : "",
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <ListItem
                  disablePadding
                  key={recent.id}
                  id={recent.id}
                  className={classes.recentListItem}
                  secondaryAction={
                    <>
                      <Tooltip title={pinned ? t("unpin") : t("pin")}>
                        <IconButton
                          size="small"
                          aria-label={pinned ? t("unpin") : t("pin")}
                          className={pinned ? undefined : "recent-action"}
                          onClick={() => {
                            togglePinRecent(recent.id);
                          }}
                        >
                          <PinIcon
                            style={{ fontSize: iconSize.base }}
                            color={pinned ? "primary" : undefined}
                          />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={t("removeRecent")}>
                        <IconButton
                          size="small"
                          edge="end"
                          aria-label={t("removeRecent")}
                          className="recent-action"
                          onClick={() => {
                            removeRecent(recent.id);
                          }}
                        >
                          <CloseIcon style={{ fontSize: iconSize.base }} />
                        </IconButton>
                      </Tooltip>
                    </>
                  }
                >
                  <ListItemButton
                    selected={recent.current === true}
                    style={{ gap: 12 }}
                    aria-busy={opening?.id === recent.id}
                    onClick={() => {
                      openRecent(recent.id);
                    }}
                  >
                    {match && <RecordingThumbnail recording={match} />}
                    <RecentSourceLabel recent={recent} hidePinIndicator />
                    {summary !== "" && (
                      <Typography variant="caption" noWrap color="textSecondary">
                        {summary}
                      </Typography>
                    )}
                    {opening?.id === recent.id && (
                      <>
                        {opening.slow && (
                          <Typography variant="caption" color="warning.main">
                            {t("recentSlow")}
                          </Typography>
                        )}
                        <CircularProgress size={16} aria-label={t("openingRecent")} />
                      </>
                    )}
                  </ListItemButton>
                </ListItem>
              );
            })}
          </List>
          {visibleRecents.length < filteredRecents.length && (
            <Button
              size="small"
              className={classes.showAllRecents}
              onClick={() => {
                setView("recent");
              }}
            >
              {t("showAllRecents", { count: filteredRecents.length })}
            </Button>
          )}
        </Stack>
      )}

      {view === "live" &&
        (liveSections.length > 0 ? (
          liveSections
        ) : (
          <Typography variant="body2" color="textSecondary">
            {t("noLiveDeviceSources")}
          </Typography>
        ))}

      {view === "recordings" && (
        <LiveRecordingsList
          query={query}
          onQueryChange={setQuery}
          lastOpenedByName={lastOpenedByName}
        />
      )}

      <Stack flex="1" style={{ minHeight: 0, display: view === "catalog" ? "flex" : "none" }}>
        <SavedCatalogs
          sources={sources}
          selected={selectedCatalog}
          select={selectCatalog}
          setSources={setSources}
          visited={visitedCatalogs}
          folder={folder}
          visible={view === "catalog"}
          query={query}
          lastOpenedByName={lastOpenedByName}
          onQueryChange={setQuery}
        />
      </Stack>
      {showOverview && (
        <Catalog
          folder={folder}
          query={query}
          lastOpenedByName={lastOpenedByName}
          onQueryChange={setQuery}
          view="list"
          sections={false}
          sort={catalogSort}
          onSortChange={setCatalogSort}
        />
      )}

      {/* Someone who has opened something knows what the app is for. */}
      {showExtras && recentSources.length > 0 && <InstallOffer />}

      {showExtras && (
        <footer className={classes.footer}>
          {!showCards && (
            <>
              <Button
                size="small"
                onClick={() => {
                  dialogActions.dataSource.open("demo");
                }}
              >
                {t("exploreSampleData")}
              </Button>
              <Button
                size="small"
                onClick={() => {
                  usePanelGuideStore.getState().show();
                }}
              >
                {t("openPanelGuide")}
              </Button>
            </>
          )}
          <div className={classes.spacer} />
          {/* The workspace is a separate step: enter it without data to set up layouts. */}
          <Button
            size="small"
            variant="outlined"
            data-testid="open-empty-workspace"
            onClick={() => {
              dialogActions.dataSource.close();
            }}
          >
            {t(hasPlayer ? "backToWorkspace" : "openEmptyWorkspace")}
          </Button>
        </footer>
      )}
    </Stack>
  );
}
