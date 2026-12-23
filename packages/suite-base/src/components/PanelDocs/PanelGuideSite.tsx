// SPDX-License-Identifier: MPL-2.0

import createCache from "@emotion/cache";
import BrightnessAutoIcon from "@mui/icons-material/BrightnessAuto";
import DarkModeIcon from "@mui/icons-material/DarkMode";
import LightModeIcon from "@mui/icons-material/LightMode";
import MenuIcon from "@mui/icons-material/Menu";
import OpenInBrowserIcon from "@mui/icons-material/OpenInBrowser";
import { Link, Typography, useMediaQuery, useTheme } from "@mui/material";
import { Fragment, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { TssCacheProvider } from "tss-react";
import { makeStyles } from "tss-react/mui";

import { AppBarContainer } from "@digitalis/suite-base/components/AppBar/AppBarContainer";
import { AppBarIconButton } from "@digitalis/suite-base/components/AppBar/AppBarIconButton";
import CssBaseline from "@digitalis/suite-base/components/CssBaseline";
import { LichtblickLogo } from "@digitalis/suite-base/components/LichtblickLogo";
import { APP_CONFIG } from "@digitalis/suite-base/constants/config";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";
import { getBuiltin } from "@digitalis/suite-base/panels";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import {
  loadPanelDocs,
  GuideList,
  guideGroups,
  GuideSearchField,
  GuideSearchResults,
  PanelDocsView,
  searchHits,
  useGuideSearch,
  type LoadedDocs,
  type RowRef,
} from "./PanelDocs";
import { GUIDE_PAGES } from "./guides";

/** A page name from the panel's title: `Raw Messages` → `raw-messages`, `3D` → `3d`. */
export function panelSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** The page a path shows: `/docs/plot` → `plot`; `/docs/` → undefined (the overview). */
export function slugFromPath(pathname: string): string | undefined {
  const last = pathname
    .split("/")
    .pop()
    ?.replace(/\.html$/, "");
  return last == undefined || last === "" || last === "index" ? undefined : last;
}

/** The page's title, e.g. `Plot · Digitalis guide`. */
export function guidePageTitle(panelTitle: string | undefined): string {
  return `${panelTitle != undefined ? `${panelTitle} · ` : ""}${APP_CONFIG.productName} guide`;
}

export type GuideSiteProps = {
  entries: LoadedDocs[];
  /** The panel shown; undefined shows the overview. */
  slug: string | undefined;
};

/** The general pages, then every built-in panel's docs by title: the same list when pre-rendering and hydrating. */
export async function loadSiteEntries(): Promise<LoadedDocs[]> {
  const panels = getBuiltin(sharedI18nObject.getFixedT(null, "panels")).sort((a, b) =>
    a.title.localeCompare(b.title),
  );
  return await loadPanelDocs([...GUIDE_PAGES, ...panels], {
    t: sharedI18nObject.getFixedT(null, "panelToolbar"),
    tButtons: sharedI18nObject.getFixedT(null, "panelButtons"),
    tShortcuts: sharedI18nObject.getFixedT(null, "keyboardShortcuts"),
  });
}

/** Exported for pre-rendering, which collects the styles a page used. */
export const tssCache = createCache({ key: "tss" });

type ColorScheme = "system" | "light" | "dark";
const COLOR_SCHEMES: readonly ColorScheme[] = ["system", "light", "dark"];
/** Read by the page shell's inline script too (docsShell in rspackConfigs.ts). */
const COLOR_SCHEME_KEY = "panelGuide.colorScheme";

const useStyles = makeStyles()((theme) => ({
  page: { height: "100vh", display: "flex", flexDirection: "column" },
  // Laid out like the app's bar: start, a centered middle, end.
  bar: {
    display: "grid",
    gridTemplateColumns: "1fr auto 1fr",
    alignItems: "center",
    height: "100%",
    padding: theme.spacing(0, 0.5),
  },
  start: { display: "flex", alignItems: "center", minWidth: 0 },
  end: { display: "flex", alignItems: "center", justifyContent: "flex-end" },
  brand: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(1),
    padding: theme.spacing(0.25, 0.75),
    borderRadius: 8,
    color: "inherit",
    fontSize: "1.75rem",
    whiteSpace: "nowrap",
    "&:hover": { backgroundColor: "rgba(255, 255, 255, 0.08)" },
  },
  brandText: { [theme.breakpoints.down("sm")]: { display: "none" } },
  search: {
    width: "min(560px, 45vw)",
    "& .MuiInputBase-root": { backgroundColor: theme.palette.background.paper },
  },
  layout: { flex: 1, display: "flex", minHeight: 0, position: "relative" },
  nav: {
    width: 260,
    flexShrink: 0,
    overflowY: "auto",
    borderRight: `1px solid ${theme.palette.divider}`,
    backgroundColor: theme.palette.background.default,
    [theme.breakpoints.down("md")]: {
      display: "none",
      position: "absolute",
      zIndex: theme.zIndex.drawer,
      top: 0,
      bottom: 0,
      left: 0,
      boxShadow: theme.shadows[8],
    },
  },
  // Wide windows show the list unless hidden; narrow ones show it over the page when opened.
  navHidden: { [theme.breakpoints.up("md")]: { display: "none" } },
  navOpen: { [theme.breakpoints.down("md")]: { display: "block" } },
  main: { flex: 1, minWidth: 0, overflowY: "auto", padding: theme.spacing(2, 4, 8) },
  cards: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
    gap: theme.spacing(1.5),
  },
  group: { display: "block", marginTop: theme.spacing(2) },
  card: {
    display: "block",
    padding: theme.spacing(1.5, 2),
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: theme.shape.borderRadius,
    color: "inherit",
    "&:hover": { borderColor: theme.palette.primary.main },
  },
}));

function GuideSite(
  props: GuideSiteProps & { scheme: ColorScheme; onScheme: (scheme: ColorScheme) => void },
): React.JSX.Element {
  const { entries, scheme, onScheme } = props;
  const { classes, cx } = useStyles();
  const { t } = useTranslation("panelToolbar");
  const [slug, setSlug] = useState(props.slug);
  const theme = useTheme();
  const wideWindow = useMediaQuery(theme.breakpoints.up("md"));
  const [listHidden, setListHidden] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [focus, setFocus] = useState<RowRef>();
  const { query, setQuery, words, visible } = useGuideSearch(entries);
  const hits = useMemo(() => searchHits(visible, words), [visible, words]);
  const selected = entries.find((entry) => panelSlug(entry.info.title) === slug);
  const href = (entry: LoadedDocs) => `./${panelSlug(entry.info.title)}`;

  // Every page is pre-rendered; switching panels in place just skips the reload.
  const open = (entry: LoadedDocs, at: RowRef | undefined) => {
    if (entry !== selected) {
      window.history.pushState(undefined, "", href(entry));
    }
    setSlug(panelSlug(entry.info.title));
    setFocus(at);
    setQuery("");
    setListOpen(false);
  };
  useEffect(() => {
    const onPopState = () => {
      setSlug(slugFromPath(window.location.pathname));
      setFocus(undefined);
      setQuery("");
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
    };
  }, [setQuery]);
  useEffect(() => {
    document.title = guidePageTitle(selected?.info.title);
  }, [selected]);

  const schemeIndex = COLOR_SCHEMES.indexOf(scheme);
  const SchemeIcon = { system: BrightnessAutoIcon, light: LightModeIcon, dark: DarkModeIcon }[
    scheme
  ];
  const schemeName = {
    system: t("colorSchemeSystem"),
    light: t("colorSchemeLight"),
    dark: t("colorSchemeDark"),
  }[scheme];

  return (
    <div className={classes.page}>
      <AppBarContainer>
        <div className={classes.bar}>
          <div className={classes.start}>
            <AppBarIconButton
              title={t("togglePanelList")}
              aria-label={t("togglePanelList")}
              onClick={() => {
                if (wideWindow) {
                  setListHidden(!listHidden);
                } else {
                  setListOpen(!listOpen);
                }
              }}
            >
              <MenuIcon />
            </AppBarIconButton>
            <Link href="./" target="_self" underline="none" className={classes.brand}>
              <LichtblickLogo fontSize="inherit" color="inherit" />
              <Typography variant="subtitle1" component="span" className={classes.brandText}>
                {t("panelGuide")}
              </Typography>
            </Link>
          </div>
          <GuideSearchField className={classes.search} query={query} setQuery={setQuery} />
          <div className={classes.end}>
            <AppBarIconButton
              title={t("colorScheme", { scheme: schemeName })}
              aria-label={t("colorScheme", { scheme: schemeName })}
              onClick={() => {
                onScheme(COLOR_SCHEMES[(schemeIndex + 1) % COLOR_SCHEMES.length]!);
              }}
            >
              <SchemeIcon />
            </AppBarIconButton>
            <AppBarIconButton
              title={t("openApp")}
              aria-label={t("openApp")}
              onClick={() => {
                window.location.assign("../");
              }}
            >
              <OpenInBrowserIcon />
            </AppBarIconButton>
          </div>
        </div>
      </AppBarContainer>
      <div className={classes.layout}>
        <nav
          className={cx(classes.nav, {
            [classes.navHidden]: listHidden,
            [classes.navOpen]: listOpen,
          })}
          aria-label={t("panelGuide")}
        >
          <GuideList
            visible={visible}
            selected={selected}
            linkTo={href}
            showEmpty
            onSelect={(entry, event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) {
                return;
              }
              event.preventDefault();
              open(entry, undefined);
            }}
          />
        </nav>
        {/* Keyed so switching panels starts at the top. */}
        <main key={slug} className={classes.main}>
          {words.length > 0 ? (
            <GuideSearchResults
              hits={hits}
              onOpen={(hit) => {
                open(hit.entry, hit.at);
              }}
            />
          ) : selected ? (
            <PanelDocsView entry={selected} words={words} focus={focus} wide />
          ) : (
            <>
              <Typography variant="h4" component="h1">
                {t("panelGuide")}
              </Typography>
              {guideGroups(visible, t).map((group) => (
                <Fragment key={group.title}>
                  <Typography
                    variant="overline"
                    color="text.secondary"
                    component="h2"
                    className={classes.group}
                  >
                    {group.title}
                  </Typography>
                  <nav className={classes.cards} aria-label={group.title}>
                    {group.entries.map((entry) => (
                      <Link
                        key={entry.info.type}
                        href={href(entry)}
                        target="_self"
                        underline="none"
                        className={classes.card}
                      >
                        <Typography variant="subtitle2">{entry.info.title}</Typography>
                        <Typography variant="body2" color="text.secondary">
                          {entry.docs.intro}
                        </Typography>
                      </Link>
                    ))}
                  </nav>
                </Fragment>
              ))}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

/**
 * The panel guide as a page of its own (`/docs/<panel>`): pre-rendered in light, so it shows at
 * once, then hydrated in the chosen color scheme (the system's by default).
 */
export function PanelGuideSite(props: GuideSiteProps): React.JSX.Element {
  const [scheme, setScheme] = useState<ColorScheme>("system");
  const [systemDark, setSystemDark] = useState(false);
  useLayoutEffect(() => {
    try {
      const stored = localStorage.getItem(COLOR_SCHEME_KEY);
      if (stored === "light" || stored === "dark") {
        setScheme(stored);
      }
    } catch {
      // Storage is blocked: follow the system.
    }
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      setSystemDark(query.matches);
    };
    update();
    query.addEventListener("change", update);
    return () => {
      query.removeEventListener("change", update);
    };
  }, []);
  const isDark = scheme === "system" ? systemDark : scheme === "dark";
  return (
    <TssCacheProvider value={tssCache}>
      <ThemeProvider isDark={isDark}>
        <CssBaseline>
          <GuideSite
            {...props}
            scheme={scheme}
            onScheme={(next) => {
              setScheme(next);
              try {
                if (next === "system") {
                  localStorage.removeItem(COLOR_SCHEME_KEY);
                } else {
                  localStorage.setItem(COLOR_SCHEME_KEY, next);
                }
              } catch {
                // Storage is blocked: the choice lasts until the page closes.
              }
            }}
          />
        </CssBaseline>
      </ThemeProvider>
    </TssCacheProvider>
  );
}
