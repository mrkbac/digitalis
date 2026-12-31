// SPDX-License-Identifier: MPL-2.0

import { useEffect, useState } from "react";

import { CatalogRecording } from "./types";

/** `recording` as the list has it, and with its details once they are loaded. */
export function useRecordingDetails(
  recording: CatalogRecording | undefined,
): CatalogRecording | undefined {
  const [loaded, setLoaded] = useState<{ listed: CatalogRecording; detailed: CatalogRecording }>();

  useEffect(() => {
    if (!recording?.loadDetails) {
      return;
    }
    let cancelled = false;
    recording.loadDetails().then(
      (detailed) => {
        if (!cancelled) {
          setLoaded({ listed: recording, detailed });
        }
      },
      () => {}, // the server may be away; what the list has stays on screen
    );
    return () => {
      cancelled = true;
    };
  }, [recording]);

  return loaded && loaded.listed === recording ? loaded.detailed : recording;
}
