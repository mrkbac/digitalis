// SPDX-License-Identifier: MPL-2.0

/**
 * The page a launch of the installed app asks for. A Foxglove-style view link (`/<org>/view?…`)
 * is the app's own page with the same query, as public/view-link-redirect.js redirects it.
 * Undefined for the address that receives shared files: public/sw-share-target.js answers it, and
 * it is no page.
 */
export function launchedPage(targetURL: string, appURL: URL): URL | undefined {
  const url = URL.parse(targetURL);
  if (url?.origin !== appURL.origin) {
    return undefined;
  }
  const scope = new URL(".", appURL).pathname;
  if (url.pathname === `${scope}share`) {
    return undefined;
  }
  if (url.pathname.startsWith(scope) && /^[^/]+\/view\/?$/.test(url.pathname.slice(scope.length))) {
    url.pathname = scope;
  }
  return url;
}

/** Whether the URL opens something, unlike the start URL a click on the app's icon launches. */
export function isLink(url: URL, appURL: URL): boolean {
  return (
    !url.searchParams.has("protocol") &&
    (url.pathname !== appURL.pathname || url.search !== "" || url.hash !== "")
  );
}

/** The guide page a link to `/docs/<page>` names: "" for the overview, undefined for other links. */
export function guidePageOf(url: URL, appURL: URL): string | undefined {
  const docs = new URL("docs", appURL).pathname;
  if (url.pathname !== docs && !url.pathname.startsWith(`${docs}/`)) {
    return undefined;
  }
  return url.pathname
    .slice(docs.length)
    .replace(/^\/|\.html$/g, "")
    .replace(/^index$/, "");
}
