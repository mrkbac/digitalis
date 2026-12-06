// SPDX-License-Identifier: MPL-2.0

import { Button, Typography } from "@mui/material";
import { memo, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { useAsync } from "@digitalis/hooks";
import {
  EmbeddedPanelContext,
  type EmbeddedPanel,
} from "@digitalis/suite-base/components/PanelToolbar/EmbeddedPanelContext";
import type { PanelComponent, PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";
import PanelSetup, {
  type Fixture,
  PanelSetupHighlightContext,
} from "@digitalis/suite-base/stories/PanelSetup";

import { stepSettingsPaths, type DemoTask, type PanelDemo } from "./PanelDocs";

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
    alignItems: "center",
    gap: theme.spacing(1),
    minHeight: 30,
  },
}));

/**
 * The panel and its settings in their own mock layout and player, so nothing touches the user's
 * layout. Memoized: the mock player sends its messages again whenever it re-renders.
 */
const DemoPanel = memo(function DemoPanel(props: {
  Panel: PanelComponent;
  childId: string;
  fixture: Fixture;
  includeSettings: boolean;
}): React.JSX.Element {
  const { Panel, childId, fixture, includeSettings } = props;
  return (
    <PanelSetup fixture={fixture} includeSettings={includeSettings} settingsWidth={280}>
      <Panel childId={childId} />
    </PanelSetup>
  );
});

/**
 * The real panel on the demo's synthetic data. Showing a task switches to the task's config and
 * highlights the settings row each step names, one step at a time.
 */
export default function PanelDemoView(props: {
  info: PanelInfo;
  load: () => Promise<{ default: PanelDemo }>;
  shown: DemoTask | undefined;
  height: number;
  onReset: () => void;
  /** Whether the panel has settings worth showing; without, the panel gets the whole frame. */
  hasSettings: boolean;
  /** Called once the demo panel is shown, so a task's steps don't run ahead of it. */
  onReady: () => void;
}): React.JSX.Element {
  const { info, load, shown, height, onReset, onReady, hasSettings } = props;
  const { classes } = useStyles();
  const { t } = useTranslation("panelToolbar");
  // The panel's settings button hides them, giving the panel the whole frame.
  const [includeSettings, setIncludeSettings] = useState(hasSettings);
  const embedded = useMemo(
    (): EmbeddedPanel => ({
      toggleSettings: () => {
        setIncludeSettings((value) => !value);
      },
    }),
    [],
  );
  // A task's steps point at its settings rows: show them.
  const shownTitle = shown?.title;
  useEffect(() => {
    if (shownTitle != undefined && hasSettings) {
      setIncludeSettings(true);
    }
  }, [shownTitle, hasSettings]);
  const loaded = useAsync(async () => {
    const [demo, panel] = await Promise.all([load(), info.module()]);
    return { demo: demo.default, Panel: panel.default };
  }, [info, load]);

  const childId = `${info.type}!demo`;
  const taskConfig = shown?.config;
  const fixture = useMemo((): Fixture | undefined => {
    const demo = loaded.value?.demo;
    return (
      demo && {
        ...demo.fixture,
        savedProps: { [childId]: { ...demo.config, ...taskConfig } },
      }
    );
  }, [loaded.value, childId, taskConfig]);

  const steps = shown?.steps;
  const step = shown?.step ?? 0;
  const highlight = useMemo(
    () =>
      steps != undefined && step < steps.length
        ? (nodes: Parameters<typeof stepSettingsPaths>[0]) => stepSettingsPaths(nodes, steps)[step]
        : undefined,
    [steps, step],
  );

  const ready = loaded.value != undefined;
  useEffect(() => {
    if (ready) {
      onReady();
    }
  }, [ready, onReady]);

  if (loaded.error) {
    return (
      <div className={classes.frame} style={{ height }}>
        <Typography variant="body2" color="error" className={classes.failed}>
          {t("demoFailed")}
        </Typography>
      </div>
    );
  }
  if (!loaded.value || !fixture) {
    return <div className={classes.frame} style={{ height }} />;
  }
  return (
    <figure className={classes.figure}>
      <div className={classes.frame} style={{ height }}>
        <EmbeddedPanelContext.Provider value={embedded}>
          <PanelSetupHighlightContext.Provider value={highlight}>
            {/* Keyed: a new task's config needs a fresh mock player. */}
            <DemoPanel
              key={`${shown?.run ?? 0}:${includeSettings}`}
              Panel={loaded.value.Panel}
              childId={childId}
              fixture={fixture}
              includeSettings={includeSettings}
            />
          </PanelSetupHighlightContext.Provider>
        </EmbeddedPanelContext.Provider>
      </div>
      <figcaption className={classes.caption}>
        <Typography variant="caption" color="text.secondary">
          {shown == undefined
            ? loaded.value.demo.caption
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
      </figcaption>
    </figure>
  );
}
