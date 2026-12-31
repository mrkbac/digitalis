// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as _ from "lodash-es";
import { useEffect, useRef } from "react";
import { useDebouncedCallback } from "use-debounce";

import Log from "@digitalis/log";
import {
  LayoutData,
  LayoutID,
  LayoutState,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useLayoutManager } from "@digitalis/suite-base/context/LayoutManagerContext";
import { defaultLayout } from "@digitalis/suite-base/providers/CurrentLayoutProvider/defaultLayout";

export function selectLayoutData(state: LayoutState): LayoutData | undefined {
  return state.selectedLayout?.data;
}

export function selectLayoutId(state: LayoutState): LayoutID | undefined {
  return state.selectedLayout?.id;
}

function selectLayoutLoading(state: LayoutState): boolean | undefined {
  return state.selectedLayout?.loading;
}

function selectFilledDefaults(state: LayoutState): LayoutData["configById"] | undefined {
  return state.selectedLayout?.filledDefaults;
}

export function selectIsEdited(state: LayoutState): boolean {
  return state.selectedLayout?.edited === true;
}

function selectIsAutomatic(state: LayoutState): boolean {
  return state.selectedLayout?.isAutomatic === true;
}

function selectStoredDefault(state: LayoutState): LayoutData | undefined {
  return state.selectedLayout?.storedDefault;
}

type OwnedLayout = {
  id: LayoutID;
  data: LayoutData;
  filledDefaults?: LayoutData["configById"];
  isEdited: boolean;
  isAutomatic: boolean;
  storedDefault?: LayoutData;
};

const log = Log.getLogger(__filename);

/** Layout edits reach storage at most this long after they happen. */
const LAYOUT_SAVE_MAX_WAIT_MS = 500;

let flushDebouncedLayout: (() => boolean) | undefined;

/**
 * Starts saving a debounced layout edit now instead of after the debounce (see
 * useSaveSessionBeforeReload; `pagehide` does the same). Returns whether an edit was pending. Its
 * write is async: LayoutManager.isBusy() reports it.
 */
export function flushPendingLayoutSave(): boolean {
  return flushDebouncedLayout?.() ?? false;
}

export function CurrentLayoutLocalStorageSyncAdapter(): React.JSX.Element {
  const currentLayoutData = useCurrentLayoutSelector(selectLayoutData);
  const currentLayoutId = useCurrentLayoutSelector(selectLayoutId);
  const loading = useCurrentLayoutSelector(selectLayoutLoading);
  const filledDefaults = useCurrentLayoutSelector(selectFilledDefaults);
  const isEdited = useCurrentLayoutSelector(selectIsEdited);
  const isAutomatic = useCurrentLayoutSelector(selectIsAutomatic);
  const storedDefault = useCurrentLayoutSelector(selectStoredDefault);

  const layoutManager = useLayoutManager();

  // The data together with the layout it belongs to. While a layout loads, the state shows the new
  // id with the previous layout's data, so keep the last loaded pair until loading ends.
  const owned = useRef<OwnedLayout | undefined>(undefined);
  if (
    loading !== true &&
    (owned.current?.id !== currentLayoutId ||
      owned.current?.data !== currentLayoutData ||
      owned.current?.isAutomatic !== isAutomatic)
  ) {
    owned.current =
      currentLayoutId != undefined && currentLayoutData != undefined
        ? {
            id: currentLayoutId,
            data: currentLayoutData,
            filledDefaults,
            isEdited,
            isAutomatic,
            storedDefault,
          }
        : undefined;
  }
  const layout = owned.current;

  const save = useDebouncedCallback(
    async (edited: Pick<OwnedLayout, "id" | "data" | "filledDefaults">) => {
      // Callers fire and forget (`void save(...)`), so nothing may reject.
      try {
        // Only the data (panel configuration), saved to the 'working' copy so the layout shows
        // as edited. Renames go through layoutManager.updateLayout separately.
        await layoutManager.updateLayout(edited);
      } catch (error) {
        log.error(error);
      }
    },
    250,
    { maxWait: LAYOUT_SAVE_MAX_WAIT_MS },
  );

  useEffect(() => {
    const flush = () => {
      const pending = save.isPending();
      void save.flush();
      return pending;
    };
    flushDebouncedLayout = flush;
    // A reload or tab close right after an edit must not drop it (layout history flushes here too)
    window.addEventListener("pagehide", flush);
    // Nor may a sync that replaces the layout
    layoutManager.on("saveedits", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      layoutManager.off("saveedits", flush);
      if (flushDebouncedLayout === flush) {
        flushDebouncedLayout = undefined;
      }
    };
  }, [layoutManager, save]);

  /** An automatic layout is made anew for each recording: only its playback speed is stored. */
  const storedSpeed = useRef<LayoutData["playbackConfig"] | undefined>(undefined);
  const prevId = useRef<LayoutID | undefined>(undefined);
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      // The layout present on mount is already stored.
      mounted.current = true;
      prevId.current = layout?.id;
      storedSpeed.current = layout?.isAutomatic === true ? layout.data.playbackConfig : undefined;
      return;
    }
    if (layout?.id !== prevId.current) {
      // Save the previous layout's pending edit to that layout before switching.
      void save.flush();
      prevId.current = layout?.id;
      storedSpeed.current = layout?.isAutomatic === true ? layout.data.playbackConfig : undefined;
      // What was just loaded is already stored. Any later change is saved, however soon it comes.
      return;
    }
    if (layout?.isAutomatic === true) {
      const { playbackConfig } = layout.data;
      // Also after undoing the edits that were stored
      if (!_.isEqual(playbackConfig, storedSpeed.current)) {
        storedSpeed.current = playbackConfig;
        void save({
          id: layout.id,
          data: { ...(layout.storedDefault ?? defaultLayout), playbackConfig },
        });
      }
    } else if (layout) {
      storedSpeed.current = undefined;
      // Values that panels only filled in must not make a layout count as changed here: a sync could
      // bring its newer version meanwhile. A revert replaces the edit that is about to be saved.
      if (layout.isEdited || save.isPending()) {
        const { id, data, filledDefaults: filled } = layout;
        void save({ id, data, filledDefaults: filled });
      }
    }
  }, [layout, save]);

  return <></>;
}
