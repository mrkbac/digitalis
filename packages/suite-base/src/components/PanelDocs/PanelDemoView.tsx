// SPDX-License-Identifier: MPL-2.0

import { Button, Link, Typography } from "@mui/material";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { useAsync } from "@digitalis/hooks";
import EmbeddedWorkspace, {
  type EmbeddedLayout,
} from "@digitalis/suite-base/components/Embed/EmbeddedWorkspace";
import { SettingsHighlightPickerContext } from "@digitalis/suite-base/components/SettingsTreeEditor/settingsHighlight";
import type { PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";

import { stepSettingsPaths, type DemoTask, type PanelDemo } from "./PanelDocs";
import { createDemoPlayer } from "./demoPlayer";

const useStyles = makeStyles()((theme) => ({
  figure: { margin: 0 },
  frame: {
    display: "flex",
    overflow: "hidden",
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: theme.shape.borderRadius,
  },
  failed: {
    padding: theme.spacing(2),
  },
  caption: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: theme.spacing(1),
    minHeight: 30,
  },
  credit: {
    marginLeft: "auto",
  },
}));

/** The demo's layout: its panel, with any panels it shows beside it to the right. */
function demoLayout(
  demo: PanelDemo,
  childId: string,
  taskConfig: Record<string, unknown> | undefined,
): EmbeddedLayout {
  const beside = Object.keys(demo.beside ?? {});
  return {
    configById: { ...demo.beside, [childId]: { ...demo.config, ...taskConfig } },
    layout:
      beside.length === 0
        ? { panels: [childId] }
        : { direction: "row", children: [childId, ...beside].map((id) => ({ panels: [id] })) },
    globalVariables: demo.globalVariables,
  };
}

/**
 * The real panel on the demo's sample data, in a workspace of its own (its own player and
 * layout), so nothing touches the user's layout. Showing a task switches to the task's config and
 * highlights the settings row each step names, one step at a time.
 */
export default function PanelDemoView(props: {
  type: PanelInfo["type"];
  module: PanelInfo["module"];
  load: () => Promise<{ default: PanelDemo }>;
  shown: DemoTask | undefined;
  /** A CSS length. */
  height: string;
  onReset: () => void;
  /** Whether the panel has settings worth showing; without, the panel gets the whole frame. */
  hasSettings: boolean;
  /** Called once the demo panel is shown, so a task's steps don't run ahead of it. */
  onReady: () => void;
}): React.JSX.Element {
  const { type, module, load, shown, height, onReset, onReady, hasSettings } = props;
  const { classes } = useStyles();
  const { t } = useTranslation("panelToolbar");
  // The panel's own module too, so a task's steps don't run while the panel is still loading.
  const loaded = useAsync(async () => {
    const [demoModule] = await Promise.all([load(), module()]);
    return demoModule.default;
  }, [load, module]);

  const childId = `${type}!demo`;
  const taskConfig = shown?.config;
  const demo = loaded.value;
  const layout = useMemo(
    () => (demo ? demoLayout(demo, childId, taskConfig) : undefined),
    [demo, childId, taskConfig],
  );
  // The file player loads on demand; if that fails, the demo says so instead of staying empty.
  const [playerFailed, setPlayerFailed] = useState(false);
  const createPlayer = useCallback(async () => {
    try {
      return await createDemoPlayer(demo?.data ?? {});
    } catch {
      setPlayerFailed(true);
      return undefined;
    }
  }, [demo]);

  const steps = shown?.steps;
  const step = shown?.step ?? 0;
  const highlight = useMemo(
    () =>
      steps != undefined && step < steps.length
        ? (nodes: Parameters<typeof stepSettingsPaths>[0]) => stepSettingsPaths(nodes, steps)[step]
        : undefined,
    [steps, step],
  );

  const ready = demo != undefined;
  useEffect(() => {
    if (ready) {
      onReady();
    }
  }, [ready, onReady]);

  if (loaded.error || playerFailed) {
    return (
      <div className={classes.frame} style={{ height }}>
        <Typography variant="body2" color="error" className={classes.failed}>
          {t("demoFailed")}
        </Typography>
      </div>
    );
  }
  if (!demo || !layout) {
    return <div className={classes.frame} style={{ height }} />;
  }
  return (
    <figure className={classes.figure}>
      <div className={classes.frame} style={{ height }}>
        <SettingsHighlightPickerContext.Provider value={highlight}>
          {/* Keyed: showing a task starts over with the task's config. */}
          <EmbeddedWorkspace
            key={shown?.run ?? 0}
            createPlayer={createPlayer}
            layout={layout}
            settingsOpen={hasSettings}
            startTime={demo.data.currentTime}
          />
        </SettingsHighlightPickerContext.Provider>
      </div>
      <figcaption className={classes.caption}>
        <Typography variant="caption" color="text.secondary">
          {shown == undefined
            ? demo.caption
            : step < shown.steps.length
              ? t("demoStep", {
                  task: shown.title,
                  step: step + 1,
                  count: shown.steps.length,
                })
              : t("demoShowing", { task: shown.title })}
        </Typography>
        {shown && (
          <Button size="small" onClick={onReset}>
            {t("demoReset")}
          </Button>
        )}
        {demo.data.credit && (
          <Link
            className={classes.credit}
            href={demo.data.credit.url}
            target="_blank"
            rel="noopener"
            variant="caption"
            color="text.secondary"
          >
            {demo.data.credit.text}
          </Link>
        )}
      </figcaption>
    </figure>
  );
}
