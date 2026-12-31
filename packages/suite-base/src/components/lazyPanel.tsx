// SPDX-License-Identifier: MPL-2.0

import { useEffect, useLayoutEffect, useState } from "react";

import EmptyState from "@digitalis/suite-base/components/EmptyState";
import { PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";
import { CircularProgress } from "@digitalis/suite-base/ui";
import { removeStartScreen } from "@digitalis/suite-base/util/startScreen";

type PanelModule = PanelInfo["module"];
type LazyPanel = {
  Component: React.ComponentType<{ childId: string }>;
  load: () => Promise<void>;
};

const lazyPanels = new WeakMap<PanelModule, LazyPanel>();

/** Panels on the page whose code still loads. */
let loadingCount = 0;

/** The first panels replace the start screen all at once, together with the rest of the app. */
function removeStartScreenOnceLoaded(): void {
  // After the effects of the other panels that appear in the same moment
  queueMicrotask(() => {
    if (loadingCount === 0) {
      removeStartScreen();
    }
  });
}

/**
 * The component of a panel module, which loads the module when it is first shown. One per module, so
 * a remounted panel tree (e.g. for a new player session) renders loaded panels right away.
 *
 * Not React.lazy: React shows what replaces a Suspense fallback at the earliest 300 ms after the last
 * fallback appeared, however fast the panel loads, and steady live updates can starve that render.
 */
export function lazyPanel(module: PanelModule): React.ComponentType<{ childId: string }> {
  return getLazyPanel(module).Component;
}

/** Loads a panel's code before the panel is shown. A failure is reported once it is shown. */
export function preloadPanel(module: PanelModule): void {
  getLazyPanel(module)
    .load()
    .catch(() => {});
}

function getLazyPanel(module: PanelModule): LazyPanel {
  const known = lazyPanels.get(module);
  if (known) {
    return known;
  }
  let Panel: Awaited<ReturnType<PanelModule>>["default"] | undefined;
  let loading: Promise<void> | undefined;
  const load = async () => {
    loading ??= module().then(
      (panelModule) => {
        Panel = panelModule.default;
      },
      (error: unknown) => {
        // The next panel shown tries again
        loading = undefined;
        throw error;
      },
    );
    await loading;
  };

  const Component = ({ childId }: { childId: string }): React.JSX.Element => {
    const [isLoaded, setIsLoaded] = useState(Panel != undefined);
    const [error, setError] = useState<{ cause: unknown }>();
    useEffect(() => {
      if (isLoaded) {
        return;
      }
      let isMounted = true;
      load().then(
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
    useLayoutEffect(() => {
      if (isLoaded) {
        removeStartScreenOnceLoaded();
        return;
      }
      loadingCount++;
      return () => {
        loadingCount--;
        removeStartScreenOnceLoaded();
      };
    }, [isLoaded]);
    if (error) {
      throw error.cause;
    }
    return isLoaded && Panel ? <Panel childId={childId} /> : <PanelLoading />;
  };
  const lazy = { Component, load };
  lazyPanels.set(module, lazy);
  return lazy;
}

/** What a panel shows while its code loads. */
export function PanelLoading(): React.JSX.Element {
  return (
    <EmptyState>
      <CircularProgress size={28} />
    </EmptyState>
  );
}
