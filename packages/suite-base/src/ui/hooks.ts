// SPDX-License-Identifier: MPL-2.0

import {
  type RefCallback,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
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
  // State, because a popup draws its content a moment after it opens
  const [element, setElement] = useState<T | null>(null);
  const wasInside = useRef(false);
  const latest = useRef(onClickAway);
  useEffect(() => {
    latest.current = onClickAway;
  });
  const isEnabled = onClickAway != undefined;
  useEffect(() => {
    if (!isEnabled || !element) {
      return;
    }
    const doc = element.ownerDocument;
    const onDocumentClick = (event: MouseEvent) => {
      const isInside = wasInside.current || event.composedPath().includes(element);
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
  }, [element, isEnabled]);
  // React events also reach here from menus that render outside of the element
  const onClick = useCallback(() => {
    wasInside.current = true;
  }, []);
  return { ref: setElement, onClick };
}

/** Per open popup, what had the focus before it, then before the popup that one was in, and so on. */
const focusedBefore = new WeakMap<Element, HTMLElement[]>();

/**
 * Gives the focus back when a popup closes, to exactly the element that had it. Base UI would go to
 * the first button inside of that element (e.g. of a whole panel), and it takes a field with
 * `autoFocus` in the popup for the one that had the focus before.
 *
 * Returns the ref of the popup, whose `finalFocus` must be `false`.
 */
export function useFocusReturn<T extends HTMLElement>(
  open: boolean,
  {
    doc: ownerDocument,
    isDisabled = false,
    isModal = true,
  }: {
    doc?: Document;
    isDisabled?: boolean;
    /** Off where the focus can be on its way to something else on the page as the popup closes. */
    isModal?: boolean;
  } = {},
): RefCallback<T> {
  const before = useRef<HTMLElement[]>([]);
  const wasOpen = useRef(false);
  const popupRef = useRef<T | null>(null);
  if (open && !wasOpen.current && typeof document !== "undefined") {
    // While rendering, since React focuses fields with `autoFocus` right after
    before.current = focusedNow(ownerDocument ?? document);
  }
  wasOpen.current = open;

  const isShown = useRef(false);
  const giveBack = useCallback(() => {
    const popup = popupRef.current;
    const focused = popup?.ownerDocument.activeElement;
    // Not when something else took it meanwhile
    const isLost = focused == undefined || focused.tagName === "BODY";
    if (popup && (popup.contains(focused ?? null) || (isLost && isModal))) {
      before.current.find(canTakeFocus)?.focus({ preventScroll: true });
    }
  }, [isModal]);
  // Not in the cleanup: React puts the focus back to where it was before the update
  useLayoutEffect(() => {
    if (isShown.current && !open && !isDisabled) {
      giveBack();
    }
    isShown.current = open;
  }, [giveBack, isDisabled, open]);
  useLayoutEffect(
    () => () => {
      // Removed while open
      if (isShown.current && !isDisabled) {
        giveBack();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return useCallback((popup: T | null) => {
    popupRef.current = popup;
    if (popup) {
      focusedBefore.set(popup, before.current);
    }
  }, []);
}

function focusedNow(doc: Document): HTMLElement[] {
  const focused = doc.activeElement as HTMLElement | null;
  if (focused == undefined || focused === doc.body) {
    return [];
  }
  let popup: Element | null = focused;
  while (popup && !focusedBefore.has(popup)) {
    popup = popup.parentElement;
  }
  return [focused, ...((popup && focusedBefore.get(popup)) ?? [])];
}

/** Whether it is still there, and not in a popup that is gone or fading out. */
function canTakeFocus(element: HTMLElement): boolean {
  return element.isConnected && element.closest("[hidden], [data-closed]") == undefined;
}
