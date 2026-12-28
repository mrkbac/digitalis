// SPDX-License-Identifier: MPL-2.0

import {
  type RefCallback,
  type Ref,
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";

/** Whether a media query matches: `"(pointer: coarse)"`, or one of `theme.breakpoints`. */
export function useMediaQuery(
  query: string,
  { defaultMatches = false }: { defaultMatches?: boolean } = {},
): boolean {
  const media = query.replace(/^@media\s*/, "");
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = queryList(media);
      list?.addEventListener("change", onChange);
      return () => list?.removeEventListener("change", onChange);
    },
    [media],
  );
  return useSyncExternalStore(
    subscribe,
    () => queryList(media)?.matches ?? defaultMatches,
    () => defaultMatches,
  );
}

function queryList(media: string): MediaQueryList | undefined {
  // Not in jsdom
  return typeof window !== "undefined" && "matchMedia" in window
    ? window.matchMedia(media)
    : undefined;
}

/** One ref that sets all of the given ones. */
export function useForkRef<T>(...refs: (Ref<T> | undefined)[]): RefCallback<T> {
  return useCallback((value: T | null) => {
    const cleanups = refs.map((ref) => {
      if (typeof ref === "function") {
        const cleanup = ref(value);
        return typeof cleanup === "function" ? cleanup : () => ref(null);
      }
      if (ref) {
        ref.current = value;
        return () => {
          ref.current = null;
        };
      }
      return undefined;
    });
    return () => {
      for (const cleanup of cleanups) {
        cleanup?.();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, refs);
}

/** Calls back for clicks and taps outside of an element and of what it renders elsewhere. */
export function useClickAway<T extends HTMLElement>(
  onClickAway: ((event: MouseEvent | TouchEvent) => void) | undefined,
): { ref: RefCallback<T>; onClick: () => void } {
  const elementRef = useRef<T | null>(null);
  const wasInside = useRef(false);
  const latest = useRef(onClickAway);
  useEffect(() => {
    latest.current = onClickAway;
  });
  const isEnabled = onClickAway != undefined;
  useEffect(() => {
    if (!isEnabled) {
      return;
    }
    const doc = elementRef.current?.ownerDocument ?? document;
    const onDocumentClick = (event: MouseEvent) => {
      const isInside =
        wasInside.current ||
        (elementRef.current != undefined && event.composedPath().includes(elementRef.current));
      wasInside.current = false;
      if (!isInside && doc.documentElement.contains(event.target as Node)) {
        latest.current?.(event);
      }
    };
    // Not the click that is just being handled, which may have shown the element
    const timer = setTimeout(() => {
      doc.addEventListener("click", onDocumentClick);
    });
    return () => {
      clearTimeout(timer);
      doc.removeEventListener("click", onDocumentClick);
    };
  }, [isEnabled]);
  const ref = useCallback((element: T | null) => {
    elementRef.current = element;
  }, []);
  // React events also reach here from menus that render outside of the element
  const onClick = useCallback(() => {
    wasInside.current = true;
  }, []);
  return { ref, onClick };
}
