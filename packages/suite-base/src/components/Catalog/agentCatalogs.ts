// SPDX-License-Identifier: MPL-2.0

import { useEffect } from "react";
import { create } from "zustand";

import { CatalogBackend, CatalogRecording } from "./types";

/** A catalog as the agent sees it: what the start page showed last. */
export type AgentCatalog = {
  name: string;
  recordings: readonly CatalogRecording[];
  /** Still reading summaries, so more recordings may come. */
  indexing: boolean;
  open: (recording: CatalogRecording) => Promise<void>;
  getFile?: (recording: CatalogRecording) => Promise<Blob | undefined>;
};

/**
 * Every catalog the start page has shown this session, by name. Entries stay after the start page
 * closes, so the agent can still search them with a recording open: their file handles and URLs
 * stay valid.
 * ponytail: keyed by name, so two catalogs with one name share an entry; key by catalog id if that
 * shows up.
 */
export const useAgentCatalogs = create<{ catalogs: Record<string, AgentCatalog> }>(() => ({
  catalogs: {},
}));

/** Offer a catalog the start page shows to the agent. */
export function useRegisterAgentCatalog(backend: CatalogBackend): void {
  const { name, recordings, progress, open, getFile } = backend;
  const indexing = progress != undefined;
  useEffect(() => {
    if (name == undefined || recordings.length === 0) {
      return;
    }
    useAgentCatalogs.setState((state) => ({
      catalogs: { ...state.catalogs, [name]: { name, recordings, indexing, open, getFile } },
    }));
  }, [name, recordings, indexing, open, getFile]);
}
