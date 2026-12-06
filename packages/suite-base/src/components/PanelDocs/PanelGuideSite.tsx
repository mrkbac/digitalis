// SPDX-License-Identifier: MPL-2.0

import createCache from "@emotion/cache";
import MenuIcon from "@mui/icons-material/Menu";
import { IconButton, Link, Typography } from "@mui/material";
import { useEffect, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { TssCacheProvider } from "tss-react";
import { makeStyles } from "tss-react/mui";

import { AppBarContainer } from "@digitalis/suite-base/components/AppBar/AppBarContainer";
import CssBaseline from "@digitalis/suite-base/components/CssBaseline";
import { LichtblickLogo } from "@digitalis/suite-base/components/LichtblickLogo";
import { APP_CONFIG } from "@digitalis/suite-base/constants/config";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";
import { getBuiltin } from "@digitalis/suite-base/panels";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import {
  loadPanelDocs,
  GuideList,
  GuideSearchField,
  PanelDocsView,
  useGuideSearch,
  type LoadedDocs,
} from "./PanelDocs";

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

/** The page's title, e.g. `Plot · Digitalis panel guide`. */
export function guidePageTitle(panelTitle: string | undefined): string {
  return `${panelTitle != undefined ? `${panelTitle} · ` : ""}${APP_CONFIG.productName} panel guide`;
}

export type GuideSiteProps = {
  entries: LoadedDocs[];
  /** The panel shown; undefined shows the overview. */
  slug: string | undefined;
};

/** Every built-in panel's docs, by title: the same list when pre-rendering and hydrating. */
export async function loadSiteEntries(): Promise<LoadedDocs[]> {
  const entries = await loadPanelDocs(getBuiltin(sharedI18nObject.getFixedT(null, "panels")), {
    t: sharedI18nObject.getFixedT(null, "panelToolbar"),
    tButtons: sharedI18nObject.getFixedT(null, "panelButtons"),
    tShortcuts: sharedI18nObject.getFixedT(null, "keyboardShortcuts"),
  });
  return entries.sort((a, b) => a.info.title.localeCompare(b.info.title));
}

/** Exported for pre-rendering, which collects the styles a page used. */
export const tssCache = createCache({ key: "tss" });

const useStyles = makeStyles()((theme) => ({
  page: { height: "100vh", display: "flex", flexDirection: "column" },
  bar: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(2),
    padding: theme.spacing(0, 1.5),
    height: "100%",
  },
  brand: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(1),
    color: "inherit",
    fontSize: "1.75rem",
    width: 260 - 12,
    flexShrink: 0,
    [theme.breakpoints.down("md")]: { width: "auto" },
  },
  // Narrow windows hide the panel list behind this button.
  menu: { color: "inherit", [theme.breakpoints.up("md")]: { display: "none" } },
  search: {
    width: 420,
    minWidth: 0,
    flexShrink: 1,
    "& .MuiInputBase-root": { backgroundColor: theme.palette.background.paper },
  },
  openApp: {
    marginLeft: "auto",
    color: "inherit",
    whiteSpace: "nowrap",
    [theme.breakpoints.down("sm")]: { display: "none" },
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
  navOpen: { [theme.breakpoints.down("md")]: { display: "block" } },
  main: { flex: 1, minWidth: 0, overflowY: "auto", padding: theme.spacing(3, 4, 8) },
  cards: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
    gap: theme.spacing(1.5),
    marginTop: theme.spacing(2),
  },
  card: {
    display: "block",
    padding: theme.spacing(1.5, 2),
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: theme.shape.borderRadius,
    color: "inherit",
    "&:hover": { borderColor: theme.palette.primary.main },
  },
}));

function GuideSite(props: GuideSiteProps): React.JSX.Element {
  const { entries } = props;
  const { classes, cx } = useStyles();
  const { t } = useTranslation("panelToolbar");
  const [slug, setSlug] = useState(props.slug);
  const [navOpen, setNavOpen] = useState(false);
  const { query, setQuery, words, visible } = useGuideSearch(entries);
  const selected = entries.find((entry) => panelSlug(entry.info.title) === slug);
  const href = (entry: LoadedDocs) => `./${panelSlug(entry.info.title)}`;

  // Every page is pre-rendered; switching panels in place just skips the reload.
  useEffect(() => {
    const onPopState = () => {
      setSlug(slugFromPath(window.location.pathname));
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
    };
  }, []);
  useEffect(() => {
    document.title = guidePageTitle(selected?.info.title);
  }, [selected]);

  return (
    <div className={classes.page}>
      <AppBarContainer>
        <div className={classes.bar}>
          <IconButton
            className={classes.menu}
            aria-label={t("panelGuide")}
            aria-expanded={navOpen}
            onClick={() => {
              setNavOpen(!navOpen);
            }}
          >
            <MenuIcon />
          </IconButton>
          <Link href="../" target="_self" underline="none" className={classes.brand}>
            <LichtblickLogo fontSize="inherit" color="inherit" />
            <Typography variant="subtitle1" component="span">
              {t("panelGuide")}
            </Typography>
          </Link>
          <GuideSearchField
            className={classes.search}
            query={query}
            setQuery={(text) => {
              setQuery(text);
              // Narrow windows: show the matches
              setNavOpen(true);
            }}
          />
          <Link href="../" target="_self" className={classes.openApp} variant="body2">
            {t("openApp")}
          </Link>
        </div>
      </AppBarContainer>
      <div className={classes.layout}>
        <nav
          className={cx(classes.nav, { [classes.navOpen]: navOpen })}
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
              window.history.pushState(undefined, "", href(entry));
              setSlug(panelSlug(entry.info.title));
              setNavOpen(false);
            }}
          />
        </nav>
        {/* Keyed so switching panels starts at the top. */}
        <main key={slug} className={classes.main}>
          {selected ? (
            <PanelDocsView entry={selected} words={words} wide />
          ) : (
            <>
              <Typography variant="h4" component="h1">
                {t("panelGuide")}
              </Typography>
              <nav className={classes.cards}>
                {visible.map((entry) => (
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
            </>
          )}
        </main>
      </div>
    </div>
  );
}

/**
 * The panel guide as a page of its own (`/docs/<panel>`): pre-rendered in dark, then hydrated in
 * the system's color scheme.
 */
export function PanelGuideSite(props: GuideSiteProps): React.JSX.Element {
  const [isDark, setDark] = useState(true);
  useLayoutEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      setDark(query.matches);
    };
    update();
    // The page hid itself until it has the right scheme (see the docs page shell).
    document.documentElement.style.visibility = "";
    query.addEventListener("change", update);
    return () => {
      query.removeEventListener("change", update);
    };
  }, []);
  return (
    <TssCacheProvider value={tssCache}>
      <ThemeProvider isDark={isDark}>
        <CssBaseline>
          <GuideSite {...props} />
        </CssBaseline>
      </ThemeProvider>
    </TssCacheProvider>
  );
}
