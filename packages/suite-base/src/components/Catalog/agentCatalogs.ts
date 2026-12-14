// SPDX-License-Identifier: MPL-2.0

import { useEffect } from "react";
import { create } from "zustand";

import { CatalogBackend, CatalogRecording } from "./types";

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
  const { id, name, note, recordings, progress, open, getFile, canRead } = backend;
  const indexing = progress != undefined;
  useEffect(() => {
    if (name == undefined || recordings.length === 0) {
      return;
    }
    const key = id ?? name;
    useAgentCatalogs.setState((state) => ({
      catalogs: {
        ...state.catalogs,
        [key]: { key, name, note, recordings, indexing, open, getFile, canRead },
      },
    }));
  }, [id, name, note, recordings, indexing, open, getFile, canRead]);
}
