// SPDX-License-Identifier: MPL-2.0

import { useEffect } from "react";
import { create } from "zustand";

import { CatalogBackend, CatalogRecording } from "./types";

/** The live recordings' catalog key, for the start page's list and the agent's. */
export const LIVE_CATALOG_KEY = "live-recordings";

/** A catalog as the agent sees it: what the start page showed last. */
export type AgentCatalog = {
  /** Unique per catalog: its id, else its name */
  key: string;
  name: string;
  /** What the agent should know about these recordings, e.g. that some data may be missing. */
  note?: string;
  recordings: readonly CatalogRecording[];
  /** Still reading summaries, so more recordings may come. */
  indexing: boolean;
  open: CatalogBackend["open"];
  getFile?: (recording: CatalogRecording) => Promise<Blob | undefined>;
  canRead?: CatalogBackend["canRead"];
};

/**
 * Every catalog the start page has shown this session, by key. Entries stay after the start page
 * closes, so the agent can still search them with a recording open: their file handles and URLs
 * stay valid.
 */
export const useAgentCatalogs = create<{ catalogs: Record<string, AgentCatalog> }>(() => ({
  catalogs: {},
}));

/** Offer a catalog the start page shows to the agent. */
export function useRegisterAgentCatalog(backend: CatalogBackend): void {
  const { id, name, recordings, progress, open, getFile, canRead } = backend;
  const indexing = progress != undefined;
  useEffect(() => {
    // The agent lists live recordings itself (loadLiveAgentCatalog): a partial scan of the start
    // page's list must not replace its complete one.
    if (name == undefined || recordings.length === 0 || id === LIVE_CATALOG_KEY) {
      return;
    }
    const key = id ?? name;
    useAgentCatalogs.setState((state) => ({
      catalogs: {
        ...state.catalogs,
        [key]: { key, name, recordings, indexing, open, getFile, canRead },
      },
    }));
  }, [id, name, recordings, indexing, open, getFile, canRead]);
}
