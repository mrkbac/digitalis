// SPDX-License-Identifier: MPL-2.0

import { add, fromSec } from "@foxglove/rostime";
import CheckIcon from "@mui/icons-material/Check";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import ErrorOutlineOutlinedIcon from "@mui/icons-material/ErrorOutlineOutlined";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import SpaceDashboardOutlinedIcon from "@mui/icons-material/SpaceDashboardOutlined";
import {
  alpha,
  ButtonBase,
  Chip,
  CircularProgress,
  IconButton,
  Link,
  Tooltip,
  Typography,
} from "@mui/material";
import { TFunction } from "i18next";
import { useSnackbar } from "notistack";
import { ReactElement, useMemo } from "react";
import { useTranslation } from "react-i18next";
import Markdown, { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { makeStyles } from "tss-react/mui";

import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@lichtblick/suite-base/components/MessagePipeline";
import Stack from "@lichtblick/suite-base/components/Stack";
import {
  useCurrentLayoutActions,
  useSelectedPanels,
} from "@lichtblick/suite-base/context/CurrentLayoutContext";
import clipboard from "@lichtblick/suite-base/util/clipboard";
import { getAllPanelIds, showPanel } from "@lichtblick/suite-base/util/tabLayout";
import { fontMonospace } from "@lichtblick/theme";

import { Clip } from "./Clip";
import { ChatMessage, ToolCall, Usage } from "./openrouter";

const useStyles = makeStyles()((theme) => ({
  user: {
    alignSelf: "flex-end",
    maxWidth: "85%",
    padding: theme.spacing(0.75, 1.25),
    borderRadius: theme.spacing(1.5),
    backgroundColor: theme.palette.action.selected,
    fontSize: theme.typography.body2.fontSize,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  answer: {
    fontSize: theme.typography.body2.fontSize,
    lineHeight: theme.typography.body2.lineHeight,
    overflowWrap: "anywhere",
    "& > :first-of-type": { marginTop: 0 },
    "& > :last-child": { marginBottom: 0 },
    "& p": { margin: theme.spacing(0.75, 0) },
    "& ul, & ol": { margin: theme.spacing(0.75, 0), paddingLeft: theme.spacing(2.5) },
    "& li": { margin: theme.spacing(0.25, 0) },
    "& h1, & h2, & h3, & h4": {
      fontSize: theme.typography.subtitle2.fontSize,
      fontWeight: theme.typography.fontWeightBold,
      margin: theme.spacing(1.25, 0, 0.5),
    },
    "& code": {
      fontFamily: fontMonospace,
      fontSize: "0.9em",
      padding: "0 3px",
      borderRadius: 3,
      backgroundColor: theme.palette.action.hover,
    },
    "& pre": { overflowX: "auto", fontSize: theme.typography.caption.fontSize },
    "& pre code": { padding: 0, backgroundColor: "transparent" },
    // Tables scroll on their own in a narrow sidebar instead of widening it.
    "& table": {
      display: "block",
      overflowX: "auto",
      borderCollapse: "collapse",
      fontSize: theme.typography.caption.fontSize,
      margin: theme.spacing(0.75, 0),
    },
    "& td, & th": {
      border: `1px solid ${theme.palette.divider}`,
      padding: theme.spacing(0.25, 0.75),
      textAlign: "left",
      whiteSpace: "nowrap",
    },
  },
  steps: { gap: theme.spacing(0.25) },
  step: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.75),
    minWidth: 0,
    color: theme.palette.text.secondary,
    fontSize: theme.typography.caption.fontSize,
    "& > span": { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  },
  turn: {
    "&:hover [data-answer-actions], &:focus-within [data-answer-actions]": { opacity: 1 },
  },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
    marginTop: theme.spacing(-1),
    marginLeft: theme.spacing(-0.75),
    color: theme.palette.text.secondary,
    opacity: 0,
    transition: theme.transitions.create("opacity", {
      duration: theme.transitions.duration.shortest,
    }),
  },
  actionsShown: { opacity: 1 },
  actionIcon: { fontSize: 14 },
  usage: { fontSize: 11, cursor: "default", fontVariantNumeric: "tabular-nums" },
  stepIcon: { fontSize: 14, flex: "none" },
  // Times and panels in answers: small pills that read as "click to go there".
  pill: {
    display: "inline-flex",
    alignItems: "center",
    gap: 2,
    padding: "0 6px 0 3px",
    borderRadius: 10,
    font: "inherit",
    fontSize: "0.92em",
    lineHeight: 1.5,
    fontVariantNumeric: "tabular-nums",
    verticalAlign: "baseline",
    transition: theme.transitions.create("background-color", {
      duration: theme.transitions.duration.shortest,
    }),
  },
  timePill: {
    color: theme.palette.primary.main,
    backgroundColor: alpha(theme.palette.primary.main, 0.12),
    "&:hover": { backgroundColor: alpha(theme.palette.primary.main, 0.22) },
  },
  panelPill: {
    color: theme.palette.text.primary,
    backgroundColor: theme.palette.action.selected,
    "&:hover": { backgroundColor: theme.palette.action.focus },
  },
  pillIcon: { fontSize: "1.1em" },
  ask: { margin: theme.spacing(0.25, 0.5, 0.25, 0) },
  screenshot: {
    maxWidth: "100%",
    maxHeight: 240,
    alignSelf: "flex-start",
    borderRadius: theme.shape.borderRadius,
    border: `1px solid ${theme.palette.divider}`,
  },
  toolInput: { margin: 0, whiteSpace: "pre-wrap", maxHeight: 300, overflow: "auto" },
}));

/**
 * Links in the agent's answers act in the app: "#t=12.3" seeks the player there, "#panel=<id>" shows
 * and selects that panel, and "#ask" sends the link's text as the user's next question.
 */
export function useMarkdownComponents(onAsk: ((text: string) => void) | undefined): Components {
  const { classes, cx } = useStyles();
  const { t } = useTranslation("agentChat");
  const { enqueueSnackbar } = useSnackbar();
  const { getCurrentLayoutState, changePanelLayout, savePanelConfigs } = useCurrentLayoutActions();
  const { setSelectedPanelIds } = useSelectedPanels();
  const seekPlayback = useMessagePipeline((ctx: MessagePipelineContext) => ctx.seekPlayback);
  const startTime = useMessagePipeline(
    (ctx: MessagePipelineContext) => ctx.playerState.activeData?.startTime,
  );
  return useMemo(
    () => ({
      a: ({ href, children }) => {
        if (href === "#ask") {
          return (
            <Chip
              size="small"
              variant="outlined"
              color="primary"
              clickable
              disabled={onAsk == undefined}
              className={classes.ask}
              label={children}
              onClick={(event) => {
                onAsk?.(event.currentTarget.textContent);
              }}
            />
          );
        }
        if (href?.startsWith("#panel=") === true) {
          let id = href.slice(7);
          try {
            id = decodeURIComponent(id);
          } catch {
            // A malformed escape from the model: keep the id as written, the click then reports it gone.
          }
          return (
            <ButtonBase
              className={cx(classes.pill, classes.panelPill)}
              onClick={() => {
                const data = getCurrentLayoutState().selectedLayout?.data;
                if (!data || !getAllPanelIds(data).includes(id)) {
                  enqueueSnackbar(t("panelGone"), { variant: "info" });
                  return;
                }
                // Brings its tab, and every tab it is nested in, to the front.
                const shown = showPanel(data, id);
                if (shown.layout !== data.layout && shown.layout != undefined) {
                  changePanelLayout({ layout: shown.layout });
                }
                const configs = Object.entries(shown.configById)
                  .filter(([panel, config]) => config !== data.configById[panel])
                  .map(([panel, config]) => ({ id: panel, config }));
                if (configs.length > 0) {
                  savePanelConfigs({ configs });
                }
                setSelectedPanelIds([id]);
              }}
            >
              <SpaceDashboardOutlinedIcon className={classes.pillIcon} />
              {children}
            </ButtonBase>
          );
        }
        if (href?.startsWith("#t=") === true) {
          const seconds = Number(href.slice(3));
          // Without a recording to seek in, the time is just text.
          if (!Number.isFinite(seconds) || !seekPlayback || !startTime) {
            return <>{children}</>;
          }
          return (
            <ButtonBase
              className={cx(classes.pill, classes.timePill)}
              title={t("jumpTo")}
              onClick={() => {
                seekPlayback(add(startTime, fromSec(seconds)));
              }}
            >
              <PlayArrowRoundedIcon className={classes.pillIcon} />
              {children}
            </ButtonBase>
          );
        }
        return (
          <Link href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </Link>
        );
      },
    }),
    [
      changePanelLayout,
      classes.ask,
      classes.panelPill,
      classes.pill,
      classes.pillIcon,
      classes.timePill,
      cx,
      enqueueSnackbar,
      getCurrentLayoutState,
      onAsk,
      savePanelConfigs,
      seekPlayback,
      setSelectedPanelIds,
      startTime,
      t,
    ],
  );
}

/** What a tool call did, in words: "Read /odom.twist.twist.linear.x" */
function describeCall(call: ToolCall, t: TFunction<"agentChat">): string {
  let args: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(call.function.arguments || "{}") as unknown;
    if (parsed != undefined && typeof parsed === "object" && !Array.isArray(parsed)) {
      args = parsed as Record<string, unknown>;
    }
  } catch {
    // described by name only
  }
  const text = (key: string) => (typeof args[key] === "string" ? args[key] : "?");
  const time = typeof args.time_s === "number" ? args.time_s : "?";
  switch (call.function.name) {
    case "get_overview":
      return t("stepOverview");
    case "get_schema":
      return t("stepSchema", { name: text("schema_name") });
    case "get_messages":
      return t("stepMessages", { path: text("path") });
    case "run_analysis":
      return t("stepAnalysis", {
        paths: Array.isArray(args.paths) ? args.paths.join(", ") : "?",
      });
    case "look_at_panel":
      return t("stepLookAt");
    case "record_clip":
      return t("stepRecordClip");
    case "check_recording":
      return t("stepHealth");
    case "get_topic_timing":
      return t("stepTiming", {
        topics: Array.isArray(args.topics) ? args.topics.join(", ") : "?",
      });
    case "get_message_at":
      return t("stepMessageAt", { path: text("path"), time });
    case "seek":
      return t("stepSeek", { time });
    case "set_playing":
      return args.playing === true ? t("stepPlay") : t("stepPause");
    case "get_layout":
      return t("stepLayout");
    case "get_panel_types":
      return t("stepPanelTypes");
    case "open_in_panel":
      return t("stepOpenIn", { paths: Array.isArray(args.paths) ? args.paths.join(", ") : "?" });
    case "add_panel":
      return t("stepAddPanel", { type: text("panel_type") });
    case "update_panel_config":
      return t("stepUpdatePanel", { panel: text("panel_id") });
    case "close_panel":
      return t("stepClosePanel", { panel: text("panel_id") });
    case "arrange_layout":
      return t("stepArrange");
    case "set_variables":
      return t("stepVariables");
    case "write_user_script":
      return t("stepScript", { name: text("name") });
    default:
      return call.function.name;
  }
}

/** One tool call as a quiet line: what it did and whether it worked, the arguments on hover. */
function ToolStep({ call, result }: { call: ToolCall; result: string | undefined }): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes } = useStyles();
  const failed = result?.startsWith("Error: ") === true;
  return (
    <Tooltip
      placement="left"
      title={
        <pre className={classes.toolInput}>
          {call.function.name} {call.function.arguments}
          {failed ? `\n${result}` : ""}
        </pre>
      }
    >
      <div className={classes.step}>
        {result == undefined ? (
          <CircularProgress size={12} color="inherit" className={classes.stepIcon} />
        ) : failed ? (
          <ErrorOutlineOutlinedIcon color="error" className={classes.stepIcon} />
        ) : (
          <CheckIcon className={classes.stepIcon} />
        )}
        <span>{describeCall(call, t)}</span>
      </div>
    </Tooltip>
  );
}

const compact = new Intl.NumberFormat(undefined, { notation: "compact" });

/**
 * What an answer used: `short` is the cost ("$0.0042", "free"), or the tokens when the server
 * reports no cost; `full` adds the exact tokens and cached tokens, for the hover.
 */
export function formatUsage(
  usage: Usage,
  t: TFunction<"agentChat">,
): { short: string; full: string } {
  const cost =
    usage.cost == undefined
      ? undefined
      : usage.cost === 0
        ? t("answerFree")
        : `$${usage.cost < 0.01 ? usage.cost.toPrecision(2) : usage.cost.toFixed(2)}`;
  const tokens = [t("answerTokens", { tokens: usage.tokens.toLocaleString() })];
  if (usage.cachedTokens > 0) {
    tokens.push(t("answerCached", { cached: usage.cachedTokens.toLocaleString() }));
  }
  return {
    short: cost ?? t("answerTokens", { tokens: compact.format(usage.tokens) }),
    full: [tokens.join(", "), ...(cost != undefined ? [cost] : [])].join(" · "),
  };
}

/** Each question with the messages answering it, as index ranges; anything before the first too. */
function turns(history: ChatMessage[]): { start: number; end: number }[] {
  if (history.length === 0) {
    return [];
  }
  const starts = history.flatMap((message, i) =>
    i > 0 && message.role === "user" && typeof message.content === "string" ? [i] : [],
  );
  return [0, ...starts].map((start, k, all) => ({
    start,
    end: (all[k + 1] ?? history.length) - 1,
  }));
}

export function ChatHistory({
  history,
  components,
  usage,
}: {
  history: ChatMessage[];
  components: Components;
  usage: Record<number, Usage>;
}): ReactElement[] {
  const { classes, cx } = useStyles();
  const { t } = useTranslation("agentChat");
  const { enqueueSnackbar } = useSnackbar();
  const results = new Map<string, string>();
  for (const message of history) {
    if (message.role === "tool") {
      results.set(message.tool_call_id, message.content);
    }
  }
  const copy = (text: string) => {
    clipboard
      .copy(text)
      .then(() => enqueueSnackbar(t("copied"), { variant: "success" }))
      .catch(() => enqueueSnackbar(t("copyFailed"), { variant: "error" }));
  };
  return turns(history).map(({ start, end }) => {
    const messages = history.slice(start, end + 1);
    // The answer's text, without tool steps: what a copy is for.
    const answer = messages
      .flatMap((message) =>
        message.role === "assistant" &&
        message.content != undefined &&
        message.content.trim() !== ""
          ? [message.content.trim()]
          : [],
      )
      .join("\n\n");
    const used = usage[start];
    const usageText = used == undefined ? undefined : formatUsage(used, t);
    return (
      <Stack key={start} gap={1.5} className={classes.turn}>
        {messages.flatMap((message, j) => renderMessage(message, start + j))}
        {(answer !== "" || usageText != undefined) && (
          // The latest answer's actions always show; older ones on hover, so they stay out of the way.
          <div
            data-answer-actions
            className={cx(classes.actions, end === history.length - 1 && classes.actionsShown)}
          >
            {answer !== "" && (
              <Tooltip title={t("copyAnswer")}>
                <IconButton
                  size="small"
                  aria-label={t("copyAnswer")}
                  onClick={() => {
                    copy(answer);
                  }}
                >
                  <ContentCopyIcon className={classes.actionIcon} />
                </IconButton>
              </Tooltip>
            )}
            {usageText != undefined && (
              <Tooltip title={usageText.full}>
                <Typography variant="caption" className={classes.usage}>
                  {usageText.short}
                </Typography>
              </Tooltip>
            )}
          </div>
        )}
      </Stack>
    );
  });

  function renderMessage(message: ChatMessage, i: number): ReactElement[] {
    switch (message.role) {
      case "user":
        if (typeof message.content !== "string") {
          // Screenshots the agent took, shown so the user sees what the model saw, and clips.
          return message.content.flatMap((part, j) =>
            part.type === "image_url"
              ? [
                  <img
                    key={`${i}-${j}`}
                    src={part.image_url.url}
                    alt=""
                    className={classes.screenshot}
                  />,
                ]
              : part.type === "video"
                ? [<Clip key={`${i}-${j}`} video={part.video} />]
                : [],
          );
        }
        return [
          <div key={i} className={classes.user}>
            {message.content}
          </div>,
        ];
      case "assistant":
        return [
          ...(message.content != undefined && message.content.trim() !== ""
            ? [
                <div key={i} className={classes.answer}>
                  <Markdown
                    remarkPlugins={[remarkGfm]}
                    components={components}
                    // An image URL is a request the model chooses: injected text could leak data.
                    disallowedElements={["img"]}
                    unwrapDisallowed
                  >
                    {message.content}
                  </Markdown>
                </div>,
              ]
            : []),
          ...(message.tool_calls != undefined && message.tool_calls.length > 0
            ? [
                <Stack key={`${i}-steps`} className={classes.steps}>
                  {message.tool_calls.map((call) => (
                    <ToolStep key={call.id} call={call} result={results.get(call.id)} />
                  ))}
                </Stack>,
              ]
            : []),
        ];
      default:
        return [];
    }
  }
}
