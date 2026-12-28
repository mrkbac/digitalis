// SPDX-License-Identifier: MPL-2.0

/** The address of a script or style sheet of this app, which a build splits into many. */
export function ownFileUrl(element: EventTarget | null): string | undefined {
  const url =
    element instanceof HTMLScriptElement
      ? element.src
      : element instanceof HTMLLinkElement && element.rel === "stylesheet"
        ? element.href
        : "";
  return url !== "" && new URL(url).origin === location.origin ? url : undefined;
}

/** Browsers keep a sheet also for a file that is missing, or that is no CSS. */
function isEmpty(sheet: CSSStyleSheet | null): boolean {
  try {
    return (sheet?.cssRules.length ?? 0) === 0;
  } catch {
    // Its rules can't be read when it was refused for its type
    return true;
  }
}

/**
 * Reports the app's own style sheets, of those the page has now, that failed to load. Decides once
 * the page has loaded: Safari runs the app's script before the style sheets beside it are in, and
 * one that is still loading looks just like one that failed.
 */
export function watchPageStyleSheets(onMissing: (url: string) => void): void {
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')];
  const check = () => {
    for (const link of links) {
      const url = ownFileUrl(link);
      if (url != undefined && isEmpty(link.sheet)) {
        onMissing(url);
      }
    }
  };
  if (document.readyState === "complete") {
    check();
  } else {
    window.addEventListener("load", check, { once: true });
  }
}
