// SPDX-License-Identifier: MPL-2.0

import { useEffect, useState } from "react";

import type { PanelAreaProps } from "./PanelArea";

let PanelArea: React.ComponentType<PanelAreaProps> | undefined;
let loading: Promise<void> | undefined;

/**
 * Loads the code that lays out panels, which the start page doesn't need. A start that goes
 * straight to a source waits for it (suite-web/src/index.tsx), so its panels appear at once; the
 * start page loads it once it is shown.
 */
export async function loadPanelArea(): Promise<void> {
  // Chunk name: the service worker keeps it with the startup files, see rspackConfigs.ts
  loading ??= import(/* webpackChunkName: "panel-area" */ "./PanelArea").then(
    (module) => {
      PanelArea = module.default;
    },
    (error: unknown) => {
      // The next call tries again
      loading = undefined;
      throw error;
    },
  );
  await loading;
}

/** PanelArea, in the same render if its code is loaded (React.lazy would show a fallback first). */
export function LazyPanelArea(props: PanelAreaProps): React.JSX.Element | undefined {
  const [isLoaded, setIsLoaded] = useState(PanelArea != undefined);
  const [error, setError] = useState<{ cause: unknown }>();
  useEffect(() => {
    if (isLoaded) {
      return;
    }
    let isMounted = true;
    loadPanelArea().then(
      () => {
        if (isMounted) {
          setIsLoaded(true);
        }
      },
      (cause: unknown) => {
        if (isMounted) {
          setError({ cause });
        }
      },
    );
    return () => {
      isMounted = false;
    };
  }, [isLoaded]);
  if (error) {
    throw error.cause;
  }
  return isLoaded && PanelArea ? <PanelArea {...props} /> : undefined;
}
