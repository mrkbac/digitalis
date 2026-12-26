// SPDX-License-Identifier: MPL-2.0

import { compare, fromNanoSec } from "@foxglove/rostime";
import {
  Alert,
  Button,
  Checkbox,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { Clip } from "@digitalis/suite-base/components/AgentChat/Clip";
import { ShareError } from "@digitalis/suite-base/components/AgentChat/capturePanel";
import {
  CLIP_FORMATS,
  CLIP_FORMAT_NAMES,
  ClipFormat,
  defaultArrangement,
  maxPanels,
} from "@digitalis/suite-base/components/AgentChat/clipLayout";
import { Dialog } from "@digitalis/suite-base/components/BackClosable";
import { useTrimStoreApi } from "@digitalis/suite-base/components/ExportRecordingDialog/trimStore";
import {
  MessagePipelineContext,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import { useCurrentLayoutActions } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { PANEL_TITLE_CONFIG_KEY, getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import { getVisiblePanelIds, isContainerPanel } from "@digitalis/suite-base/util/tabLayout";

import { recordVideo } from "./recordVideo";
import { useRecordVideo } from "./useRecordVideo";

const LENGTHS_S = [5, 10, 30, 60] as const;
type Length = (typeof LENGTHS_S)[number] | "untilStopped";

/** The last choices, for the next video in this window. */
const lastChoices: { format: ClipFormat | "layout"; length: Length } = {
  format: "layout",
  length: 10,
};

const useStyles = makeStyles()((theme) => ({
  content: {
    display: "flex",
    flexDirection: "column",
    gap: theme.spacing(2),
  },
  panels: {
    display: "flex",
    flexDirection: "column",
    // Cuts a row in half, so a longer list shows that it scrolls
    maxHeight: 190,
    overflowY: "auto",
  },
}));

/**
 * The panels a video can show, in layout order: of a Tab or Stack panel, the panels it shows. Not
 * those in a window of their own, which a capture of this tab doesn't see.
 */
function shownPanelIds(data: LayoutData): string[] {
  return getVisiblePanelIds(data).filter(
    (id) =>
      !isContainerPanel(id) &&
      document.querySelector(
        `[data-testid="workspace-panels"] [data-panel-id="${CSS.escape(id)}"]`,
      ) != undefined,
  );
}

/** Sets up a video of the layout or some of its panels, and shows it when it is recorded. */
export default function RecordVideoDialog(): ReactNode {
  const phase = useRecordVideo((store) => store.state.phase);
  // Unmounted while recording, so nothing of it draws into the video.
  return phase === "setup" ? <Setup /> : phase === "done" ? <Done /> : undefined;
}

function Setup(): ReactNode {
  const { classes } = useStyles();
  const { t } = useTranslation("recordVideo");
  const state = useRecordVideo((store) => store.state);
  const close = useRecordVideo((store) => store.close);
  const panels = useShownPanels();
  const startPlayback = useStartPlayback();
  const [format, setFormat] = useState(lastChoices.format);
  const [length, setLength] = useState(lastChoices.length);
  const [checked, setChecked] = useState<readonly string[]>(() =>
    panels.slice(0, 1).map(({ id }) => id),
  );

  const arrangement = format === "layout" ? undefined : defaultArrangement(format);
  const max = format === "layout" ? 0 : maxPanels(format, defaultArrangement(format));
  // In layout order, whichever was checked first.
  const panelIds = panels
    .map(({ id }) => id)
    .filter((id) => checked.includes(id))
    .slice(0, max);

  const start = () => {
    lastChoices.format = format;
    lastChoices.length = length;
    let stopPlayback: (() => void) | undefined;
    void recordVideo(
      format === "layout" ? "layout" : { format, arrangement: arrangement!, panelIds },
      {
        durationMs: length === "untilStopped" ? undefined : length * 1000,
        onStart: () => {
          stopPlayback = startPlayback();
        },
        onEnd: () => {
          stopPlayback?.();
        },
      },
    );
  };

  const error = state.phase === "setup" ? state.error : undefined;
  return (
    <Dialog open onClose={close} maxWidth="xs" fullWidth aria-labelledby="record-video-title">
      <DialogTitle id="record-video-title">{t("title")}</DialogTitle>
      <DialogContent className={classes.content}>
        {error && (
          <Alert severity="error">
            {error instanceof ShareError
              ? t(error.reason)
              : t("failed", { message: error.message })}
          </Alert>
        )}
        <div>
          <Typography variant="subtitle2" gutterBottom>
            {t("show")}
          </Typography>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={format}
            aria-label={t("show")}
            onChange={(_event, value: ClipFormat | "layout" | null) => {
              if (value) {
                setFormat(value);
              }
            }}
          >
            <ToggleButton value="layout">{t("wholeLayout")}</ToggleButton>
            {CLIP_FORMAT_NAMES.map((name) => (
              <ToggleButton key={name} value={name} disabled={panels.length === 0}>
                {name}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Typography variant="caption" color="text.secondary" component="div">
            {format === "layout"
              ? t("wholeLayoutHelp")
              : t(`formatHelp_${arrangement!}`, { ...CLIP_FORMATS[format], count: max })}
          </Typography>
        </div>
        {/* Always there, so choosing a format doesn't move the rest of the dialog. */}
        <div>
          <Typography variant="subtitle2" gutterBottom>
            {t("panels")}
          </Typography>
          <div className={classes.panels} role="group" aria-label={t("panels")}>
            {panels.map(({ id, title }) => {
              const isChecked = format === "layout" || panelIds.includes(id);
              return (
                <FormControlLabel
                  key={id}
                  label={title}
                  disabled={format === "layout" || (!isChecked && panelIds.length >= max)}
                  control={
                    <Checkbox
                      size="small"
                      checked={isChecked}
                      onChange={() => {
                        setChecked(
                          isChecked ? panelIds.filter((other) => other !== id) : [...panelIds, id],
                        );
                      }}
                    />
                  }
                />
              );
            })}
          </div>
        </div>
        <div>
          <Typography variant="subtitle2" gutterBottom>
            {t("length")}
          </Typography>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={length}
            aria-label={t("length")}
            onChange={(_event, value: Length | null) => {
              if (value != undefined) {
                setLength(value);
              }
            }}
          >
            {LENGTHS_S.map((seconds) => (
              <ToggleButton key={seconds} value={seconds}>
                {t("seconds", { count: seconds })}
              </ToggleButton>
            ))}
            <ToggleButton value="untilStopped">{t("untilStopped")}</ToggleButton>
          </ToggleButtonGroup>
        </div>
        <Typography variant="body2" color="text.secondary">
          {t("shareHint")}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button color="inherit" onClick={close}>
          {t("cancel")}
        </Button>
        <Button
          variant="contained"
          disabled={format !== "layout" && panelIds.length === 0}
          onClick={start}
        >
          {t("record")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function Done(): ReactNode {
  const { t } = useTranslation("recordVideo");
  const state = useRecordVideo((store) => store.state);
  const close = useRecordVideo((store) => store.close);
  const show = useRecordVideo((store) => store.show);
  if (state.phase !== "done") {
    return undefined;
  }
  return (
    <Dialog
      open
      // A stray click beside the dialog must not throw the video away.
      onClose={(_event, reason) => {
        if (reason !== "backdropClick") {
          close();
        }
      }}
      maxWidth="sm"
      aria-labelledby="record-video-title"
    >
      <DialogTitle id="record-video-title">{t("doneTitle")}</DialogTitle>
      <DialogContent>
        <Clip video={state.video} downloadLabel={t("download")} />
      </DialogContent>
      <DialogActions>
        <Button
          color="inherit"
          onClick={() => {
            close();
            show();
          }}
        >
          {t("recordAgain")}
        </Button>
        <Button onClick={close}>{t("close")}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** The panels on screen when the dialog opened, with the names the user knows them by. */
function useShownPanels(): readonly { id: string; title: string }[] {
  const { t } = useTranslation("recordVideo");
  const { getCurrentLayoutState } = useCurrentLayoutActions();
  const panelCatalog = usePanelCatalog();
  const [panels] = useState(() => {
    const data = getCurrentLayoutState().selectedLayout?.data;
    const named = (data ? shownPanelIds(data) : []).map((id) => {
      const custom = data?.configById[id]?.[PANEL_TITLE_CONFIG_KEY];
      const type = getPanelTypeFromId(id);
      return {
        id,
        title:
          typeof custom === "string" && custom !== ""
            ? custom
            : (panelCatalog.getPanelByType(type)?.title ?? type),
      };
    });
    return named.map(({ id, title }) => {
      const sameName = named.filter((other) => other.title === title);
      const number = sameName.findIndex((other) => other.id === id) + 1;
      return { id, title: sameName.length > 1 ? t("panelNumber", { title, number }) : title };
    });
  });
  return panels;
}

const isAtEnd = ({ playerState }: MessagePipelineContext, cutEnd: bigint | undefined): boolean => {
  const { currentTime, endTime } = playerState.activeData ?? {};
  const end = cutEnd != undefined ? fromNanoSec(cutEnd) : endTime;
  return currentTime != undefined && end != undefined && compare(currentTime, end) >= 0;
};

/**
 * Starts playback if it is paused, from the start when it is at the end, as the play button does.
 * Returns what puts it back to paused. Live sources without playback just keep going.
 */
function useStartPlayback(): () => (() => void) | undefined {
  const getPipeline = useMessagePipelineGetter();
  const trimStore = useTrimStoreApi();
  return () => {
    const pipeline = getPipeline();
    const { startPlayback, seekPlayback, playerState } = pipeline;
    if (!startPlayback || playerState.activeData?.isPlaying === true) {
      return undefined;
    }
    const cut = trimStore.getState();
    const isLive = playerState.capabilities.includes(PLAYER_CAPABILITIES.liveHistory);
    const start =
      cut.start != undefined ? fromNanoSec(cut.start) : playerState.activeData?.startTime;
    if (!isLive && start && isAtEnd(pipeline, cut.end)) {
      seekPlayback?.(start);
    }
    startPlayback();
    return () => {
      getPipeline().pausePlayback?.();
    };
  };
}
