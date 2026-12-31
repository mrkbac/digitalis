// SPDX-License-Identifier: MPL-2.0

import { LEFT_SIDEBAR_MIN_WIDTH_PX } from "@digitalis/suite-base/src/components/Sidebars/constants.ts";
import { LOGO_MARK } from "@digitalis/suite-base/src/components/logoMark.ts";
import {
  LOCAL_STORAGE_APP_CONFIGURATION,
  LOCAL_STORAGE_START_HAS_FOLDER,
  SESSION_STORAGE_LAST_FILE_SOURCE,
  SESSION_STORAGE_LICHTBLICK_WORKSPACE,
} from "@digitalis/suite-base/src/constants/browserStorageKeys.ts";
import { appBar } from "@digitalis/suite-base/src/i18n/en/appBar.ts";
import { openDialog } from "@digitalis/suite-base/src/i18n/en/openDialog.ts";
import { START_SCREEN_ID } from "@digitalis/suite-base/src/util/startScreen.ts";
import {
  CircleQuestionMark,
  Columns2,
  Database,
  Ellipsis,
  FolderOpen,
  Search,
} from "@digitalis/theme/src/iconPaths.ts";

const icon = (path: string) => `<svg viewBox="0 0 24 24"><path d="${path}"/></svg>`;

function logo(productName: string): string {
  const { color, viewBox, shape, signal, gaps } = LOGO_MARK;
  return `<svg class="logo" viewBox="0 0 136 34"><g transform="translate(1 0) scale(0.425)"><mask id="start-logo" maskUnits="userSpaceOnUse" x="0" y="0" width="${viewBox}" height="${viewBox}" stroke="black" fill="none"><rect width="${viewBox}" height="${viewBox}" fill="white" stroke="none"/><path d="${signal.d}" stroke-width="${signal.strokeWidth}" stroke-linejoin="round"/><path d="${gaps.d}" stroke-width="${gaps.strokeWidth}"/></mask><path fill="${color}" d="${shape}" mask="url(#start-logo)"/></g><text x="42" y="25" font-size="24" font-weight="700" letter-spacing="-0.8">${productName}</text></svg>`;
}

const card = (path: string, title: string, hint: string) =>
  `<div class="card" data-click="${title}"><span>${icon(path)}</span><div><b>${title}</b><small>${hint}</small></div></div>`;

/**
 * Picks what the app will show before anything is drawn, from what Workspace.tsx, Start.tsx and
 * ColorSchemeThemeProvider.tsx look at: a link that opens a recording gets the empty workspace with
 * its sidebars as they were, a reload of a local file the app bar only, the embed page and the guide
 * nothing. Remembers the last click for takeEarlyClick().
 */
const SCRIPT = `
(() => {
  const screen = document.getElementById(${JSON.stringify(START_SCREEN_ID)});
  const params = new URLSearchParams(location.search);
  let scheme = "system", page = "start";
  try {
    scheme = JSON.parse(localStorage.getItem(${JSON.stringify(`${LOCAL_STORAGE_APP_CONFIGURATION}colorScheme`)})) ?? scheme;
    if (localStorage.getItem(${JSON.stringify(LOCAL_STORAGE_START_HAS_FOLDER)}) != null) page = "folder";
    if (sessionStorage.getItem(${JSON.stringify(SESSION_STORAGE_LAST_FILE_SOURCE)}) != null) page = "bar";
  } catch {}
  if (params.has("catalog")) page = "bar";
  if (params.has("ds")) page = "workspace";
  if (location.pathname === "/embed" || location.pathname.startsWith("/docs")) page = "none";
  screen.dataset.page = page;
  screen.toggleAttribute("data-live", /^(foxglove|rosbridge)-websocket$|^tailscale$/.test(params.get("ds")));
  let sidebars;
  try {
    sidebars = JSON.parse(localStorage.getItem(${JSON.stringify(SESSION_STORAGE_LICHTBLICK_WORKSPACE)}))?.state?.sidebars;
  } catch {}
  // As Sidebars/index.tsx: the left size is a width, the right one is where the sidebar starts
  const width = (percentage) => \`round(\${percentage ?? 32000 / innerWidth}%, 1px)\`;
  const { left, right } = sidebars ?? {};
  if (left?.open !== false) screen.style.setProperty("--left", \`max(${LEFT_SIDEBAR_MIN_WIDTH_PX}px, \${width(left?.size)})\`);
  if (right?.open === true) screen.style.setProperty("--right", width(right.size == null ? null : 100 - right.size));
  screen.dataset.colorMode =
    scheme === "dark" || (scheme === "system" && matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light";
  screen.addEventListener("click", (event) => {
    const target = event.target.closest("[data-click]");
    if (target == null || page === "bar" || page === "workspace") return;
    screen.querySelector(".clicked")?.classList.remove("clicked");
    target.classList.add("clicked");
    screen.dataset.clicked = target.dataset.click;
  });
})();`;

/** The markup of the start page for index.html, see startScreen.css. */
export function startScreen(productName: string): string {
  const t = openDialog;
  const tabs = [t.tabAll, t.tabCatalog, t.tabRecent, t.tabRecordings, t.tabLive];
  return `<div id="${START_SCREEN_ID}" aria-hidden="true">
        <header>${logo(productName)}<div class="command" data-click="${appBar.searchCommands}">${icon(Search)}${appBar.searchCommands}</div></header>
        <div class="progress"></div>
        <main><div class="page">
          <h1>${t.startTitle}</h1>
          <div class="address"><div class="box"><i class="spinner"></i>${t.startLoading}</div><div class="button open">${t.open}</div><div class="button with-folder" data-click="${t.openLocalFiles}">${t.openLocalFiles}</div><div class="button with-folder" data-click="${t.compareRecordings}">${t.compareRecordings}</div><svg class="more" viewBox="0 0 24 24"><path d="${Ellipsis}"/></svg></div>
          <div class="tabs">${tabs.map((tab) => `<span data-click="${tab}">${tab}</span>`).join("")}</div>
          <div class="cards">${[
            card(FolderOpen, t.openLocalFiles, t.openLocalFilesHint),
            card(Columns2, t.compareRecordings, t.compareRecordingsHint),
            card(Database, t.exploreSampleData, t.exploreSampleDataHint),
            card(CircleQuestionMark, t.openPanelGuide, t.openPanelGuideHint),
          ].join("")}</div>
        </div></main>
        <div class="sidebars"><div class="left"></div><div class="right"></div></div>
        <div class="playback"></div>
      </div>
      <script>${SCRIPT}</script>`;
}
