// SPDX-License-Identifier: MPL-2.0

import { add, fromSec } from "@foxglove/rostime";
import AddCommentOutlinedIcon from "@mui/icons-material/AddCommentOutlined";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import BookmarkAddOutlinedIcon from "@mui/icons-material/BookmarkAddOutlined";
import CheckIcon from "@mui/icons-material/Check";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import ErrorOutlineOutlinedIcon from "@mui/icons-material/ErrorOutlineOutlined";
import HistoryIcon from "@mui/icons-material/History";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import SpaceDashboardOutlinedIcon from "@mui/icons-material/SpaceDashboardOutlined";
import StopIcon from "@mui/icons-material/Stop";
import UndoIcon from "@mui/icons-material/Undo";
import {
  alpha,
  Alert,
  Button,
  ButtonBase,
  Chip,
  CircularProgress,
  IconButton,
  InputAdornment,
  Link,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { TFunction } from "i18next";
import { useSnackbar } from "notistack";
import {
  ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import Markdown, { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { makeStyles } from "tss-react/mui";

import Logger from "@lichtblick/log";
import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@lichtblick/suite-base/components/MessagePipeline";
import Stack from "@lichtblick/suite-base/components/Stack";
import {
  useCurrentLayoutActions,
  useSelectedPanels,
} from "@lichtblick/suite-base/context/CurrentLayoutContext";
import { LayoutData } from "@lichtblick/suite-base/context/CurrentLayoutContext/actions";
import { useAppConfigurationValue } from "@lichtblick/suite-base/hooks/useAppConfigurationValue";
import { HISTORY_LIMIT } from "@lichtblick/suite-base/providers/CurrentLayoutProvider/layoutHistory";
import clipboard from "@lichtblick/suite-base/util/clipboard";
import { randomUUID } from "@lichtblick/suite-base/util/randomUUID";
import { getAllPanelIds, showPanel } from "@lichtblick/suite-base/util/tabLayout";
import { fontMonospace } from "@lichtblick/theme";

import { InstructionsIndicator, NOTIFY_SETTING, useAgentInstructions } from "./AgentSettings";
import { ApprovalCard, useApprovedTools } from "./Approval";
import { ChatMenu } from "./ChatMenu";
import { EndpointForm } from "./EndpointForm";
import { ModelPicker } from "./ModelPicker";
import { SavedChats } from "./SavedChats";
import { answerFinished, useAgentStatus } from "./agentStatus";
import { chatTitle, saveChat, SavedChat } from "./chatStore";
import { debugInfo } from "./debugInfo";
import { Endpoint, isLocalEndpoint, parseEndpoints } from "./endpoints";
import { defaultModel, listToolModels, ModelInfo } from "./models";
import {
  addUsage,
  AuthError,
  ChatMessage,
  getSpendable,
  login,
  runOpenRouter,
  ToolCall,
  Usage,
} from "./openrouter";
import { useAgentTools } from "./useAgentTools";

const log = Logger.getLogger(__filename);

const selectPlayerId = (ctx: MessagePipelineContext) => ctx.playerState.playerId;
const selectSourceName = (ctx: MessagePipelineContext) => ctx.playerState.name;

const MODEL_SETTING = "agent.model";
const ZDR_SETTING = "agent.zeroDataRetentionOnly";
/** The user's OpenRouter key, kept so a reload stays logged in; logging out deletes it. */
const KEY_SETTING = "agent.openRouterKey";
/** The user's own servers as JSON, their keys included, kept like the OpenRouter key */
const ENDPOINTS_SETTING = "agent.endpoints";
/** The id of the server in use; unset means OpenRouter */
const ENDPOINT_SETTING = "agent.endpoint";
/** Questions the user saved, as a JSON list of strings, offered in every new chat */
const PROMPTS_SETTING = "agent.prompts";

/** The saved questions; anything else in the setting is dropped. */
function parsePrompts(json: string | undefined): string[] {
  try {
    const parsed = JSON.parse(json ?? "[]") as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((prompt): prompt is string => typeof prompt === "string")
      : [];
  } catch {
    return [];
  }
}

const useStyles = makeStyles()((theme) => ({
  root: { height: "100%", minHeight: 0 },
  header: {
    padding: theme.spacing(0.5, 0.5, 0.5, 1.5),
    borderBottom: `1px solid ${theme.palette.divider}`,
  },
  messages: { flex: 1, overflowY: "auto", padding: theme.spacing(1.5), minHeight: 0 },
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
  undo: { alignSelf: "flex-start" },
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
  footer: { padding: theme.spacing(1), borderTop: `1px solid ${theme.palette.divider}` },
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
  chip: { alignSelf: "flex-start", maxWidth: "100%" },
  toolInput: { margin: 0, whiteSpace: "pre-wrap", maxHeight: 300, overflow: "auto" },
}));

/**
 * Links in the agent's answers act in the app: "#t=12.3" seeks the player there, "#panel=<id>" shows
 * and selects that panel, and "#ask" sends the link's text as the user's next question.
 */
function useMarkdownComponents(onAsk: ((text: string) => void) | undefined): Components {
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

function LoginForm({
  onKey,
  reason,
  endpoints,
  onPickEndpoint,
  onAddEndpoint,
}: {
  onKey: (key: string) => void;
  /** Why the user is logged out, e.g. an expired key */
  reason: string | undefined;
  /** The user's own servers, which need no OpenRouter login */
  endpoints: Endpoint[];
  onPickEndpoint: (endpoint: Endpoint) => void;
  onAddEndpoint: () => void;
}): ReactElement {
  const { t } = useTranslation("agentChat");
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState(reason);
  const [waiting, setWaiting] = useState(false);
  // The app can't see the login window close, so the button stays clickable: a new click starts
  // over and the older attempt's outcome is ignored.
  const attempt = useRef(0);
  // A login finishing after the form is gone (a pasted key, then a logout) must not log in again.
  useEffect(
    () => () => {
      attempt.current++;
    },
    [],
  );
  return (
    <Stack gap={1.5} padding={2}>
      <Typography variant="body2">{t("intro")}</Typography>
      <Button
        variant="contained"
        onClick={() => {
          const current = ++attempt.current;
          setWaiting(true);
          setError(undefined);
          login().then(
            (key) => {
              if (current === attempt.current) {
                onKey(key);
              }
            },
            (err: unknown) => {
              if (current === attempt.current) {
                setWaiting(false);
                setError(err instanceof Error ? err.message : String(err));
              }
            },
          );
        }}
      >
        {t("login")}
      </Button>
      {waiting && (
        <Typography variant="body2" color="text.secondary">
          {t("waitingForLogin")}
        </Typography>
      )}
      {error != undefined && <Alert severity="warning">{error}</Alert>}
      <Typography variant="body2" color="text.secondary">
        {t("switchAccount")}{" "}
        <Link href="https://openrouter.ai" target="_blank" rel="noopener">
          {t("openOpenRouter")}
        </Link>
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t("privacy")}
      </Typography>
      <TextField
        label={t("pasteKey")}
        type="password"
        size="small"
        autoComplete="off"
        value={pasted}
        onChange={(event) => {
          setPasted(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && pasted.trim() !== "") {
            onKey(pasted.trim());
          }
        }}
      />
      <Typography variant="body2" color="text.secondary">
        {t("ownServerIntro")}
      </Typography>
      <Stack direction="row" gap={1} flexWrap="wrap">
        {endpoints.map((endpoint) => (
          <Button
            key={endpoint.id}
            variant="outlined"
            size="small"
            onClick={() => {
              onPickEndpoint(endpoint);
            }}
          >
            {t("useServer", { name: endpoint.name, model: endpoint.model })}
          </Button>
        ))}
        <Button variant="outlined" size="small" color="inherit" onClick={onAddEndpoint}>
          {t("addServer")}
        </Button>
      </Stack>
    </Stack>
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

function ChatHistory({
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
          // Screenshots the agent took, shown so the user sees what the model saw.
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

export default function AgentChat(): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes } = useStyles();
  const [apiKey, setApiKey] = useAppConfigurationValue<string>(KEY_SETTING);
  const [endpointsJson, setEndpointsJson] = useAppConfigurationValue<string>(ENDPOINTS_SETTING);
  const endpoints = useMemo(() => parseEndpoints(endpointsJson), [endpointsJson]);
  const [promptsJson, setPromptsJson] = useAppConfigurationValue<string>(PROMPTS_SETTING);
  const prompts = useMemo(() => parsePrompts(promptsJson), [promptsJson]);
  const instructions = useAgentInstructions();
  const [notify = false] = useAppConfigurationValue<boolean>(NOTIFY_SETTING);
  const savePrompts = (next: string[]) => {
    void setPromptsJson(JSON.stringify(next));
  };
  const [endpointId, setEndpointId] = useAppConfigurationValue<string>(ENDPOINT_SETTING);
  // For accounts that allow only providers keeping no data: other models would fail every request.
  const [zdrOnly = false, setZdrOnly] = useAppConfigurationValue<boolean>(ZDR_SETTING);
  /** The servers usable now: only ones on this machine while no data may be retained */
  const usableEndpoints = useMemo(
    () => (zdrOnly ? endpoints.filter(isLocalEndpoint) : endpoints),
    [endpoints, zdrOnly],
  );
  /** The user's own server in use instead of OpenRouter */
  const endpoint = usableEndpoints.find((candidate) => candidate.id === endpointId);
  /** The server form, open on a server or on a new one ("new") */
  const [editing, setEditing] = useState<Endpoint | "new" | undefined>();
  const [logoutReason, setLogoutReason] = useState<string | undefined>();
  const [savedModel, setSavedModel] = useAppConfigurationValue<string>(MODEL_SETTING);
  const [allModels, setModels] = useState<ModelInfo[]>([]);
  const models = useMemo(
    () => (zdrOnly ? allModels.filter((m) => m.zdr) : allModels),
    [allModels, zdrOnly],
  );
  /** US$ left for paid models; undefined until known (or when OpenRouter doesn't say) */
  const [credit, setCredit] = useState<number | undefined>();
  const canPay = credit == undefined || credit > 0;
  // A saved paid model without credits would fail on the first question: start on a free one.
  const model =
    models.find((candidate) => candidate.id === savedModel && (candidate.free || canPay)) ??
    defaultModel(models);
  const vision = endpoint ? endpoint.vision : (model?.vision ?? false);
  const layoutActions = useCurrentLayoutActions();
  const allTools = useAgentTools({ vision });
  // The layout before the agent's first change in the latest answer, to undo it all. Kept as data,
  // not a step number: the history drops its oldest steps, which shifts the numbers.
  const [undoTo, setUndoTo] = useState<LayoutData | undefined>();
  const undoToRef = useRef<LayoutData | undefined>(undefined);
  const changesRef = useRef(0);
  const onApproved = useCallback(() => {
    // Undo goes back through the layout history, which keeps HISTORY_LIMIT steps. A change can
    // take two (open_in_panel adds a panel, then fills it), so stop before the first falls out.
    if (++changesRef.current > HISTORY_LIMIT / 2) {
      throw new Error(
        "That's as many changes as one answer can make and still undo. Stop here, say what is left, and the user can ask to continue.",
      );
    }
    if (undoToRef.current == undefined) {
      undoToRef.current = layoutActions.getCurrentLayoutState().selectedLayout?.data;
      setUndoTo(undoToRef.current);
    }
  }, [layoutActions]);
  // Re-render as the history changes, so the button goes once the step falls out of it. That also
  // covers a miss: a change within COALESCE_MS of an edit to the same thing replaces its step
  // instead of adding one, and then there is no step to go back to and no button.
  const layoutHistory = useSyncExternalStore(
    layoutActions.subscribeLayoutHistory,
    layoutActions.getLayoutHistory,
  );
  // Only once something changed: a change that failed leaves the layout as it was.
  const canUndo =
    undoTo != undefined &&
    layoutHistory.entries[layoutHistory.index]?.data !== undoTo &&
    layoutHistory.entries.some((entry) => entry.data === undoTo);
  const { tools, pending } = useApprovedTools(allTools, onApproved);

  const [history, setHistory] = useState<ChatMessage[]>([]);
  /** Where this chat is saved; set with its first question */
  const [chatId, setChatId] = useState<string | undefined>();
  // Set together with chatId, so a delete finishing before the next render sees the chat open now.
  const chatIdRef = useRef(chatId);
  const [showChats, setShowChats] = useState(false);
  const sourceName = useMessagePipeline(selectSourceName);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | undefined>();
  /** The last run stopped at its round limit and can go on. */
  const [canContinue, setCanContinue] = useState(false);
  // An error belongs to the server that gave it: debug info hides only a custom server's errors,
  // so one must not stay up, unhidden, after switching to OpenRouter.
  const serverId = endpoint?.id;
  useEffect(() => {
    setError(undefined);
    setCanContinue(false);
  }, [serverId]);
  const [abort, setAbort] = useState<AbortController | undefined>();
  const running = abort != undefined;
  useEffect(() => {
    useAgentStatus.setState({ status: pending ? "waiting" : running ? "working" : "idle" });
  }, [pending, running]);
  useEffect(
    () => () => {
      useAgentStatus.setState({ status: "idle" });
    },
    [],
  );
  // Text a panel's "Ask the agent" put here: into the input, for the user to finish the question.
  const askedDraft = useAgentStatus((state) => state.draft);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (askedDraft != undefined) {
      setDraft(askedDraft);
      useAgentStatus.setState({ draft: undefined });
      inputRef.current?.focus();
    }
  }, [askedDraft]);

  const [modelLoads, setModelLoads] = useState(0);
  /** Why OpenRouter's model list didn't load; no matter while the user's own server is in use */
  const [modelsError, setModelsError] = useState<string | undefined>();
  useEffect(() => {
    listToolModels()
      .then((loaded) => {
        setModels(loaded);
        setModelsError(undefined);
      })
      .catch((err: unknown) => {
        setModelsError(err instanceof Error ? err.message : String(err));
      });
  }, [modelLoads]);
  const shownError = error ?? (endpoint == undefined ? modelsError : undefined);

  const [creditChecks, setCreditChecks] = useState(0);
  useEffect(() => {
    if (apiKey == undefined) {
      setCredit(undefined);
      return;
    }
    let current = true;
    getSpendable(apiKey)
      .then((amount) => {
        if (current) {
          setCredit(amount);
        }
      })
      // Not knowing the balance blocks nothing: a paid question then fails with its own message.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [apiKey, creditChecks]);

  // A chat is about one data source: its times and findings mean nothing for the next one.
  const playerId = useMessagePipeline(selectPlayerId);
  // Stop a running chat when the sidebar closes or the source changes.
  useEffect(() => () => abort?.abort(), [abort, playerId]);
  // The history as last saved or opened: opening a chat must not save it again, which would move
  // it to the top and bring it back if it was just deleted.
  const savedHistory = useRef<ChatMessage[]>([]);
  // The data source a chat is about: kept from when it started, also when it's opened later.
  const chatSource = useRef<string | undefined>(undefined);
  // What each answer used, by its question's index. A ref too, so saving reads the latest.
  const [usage, setUsage] = useState<Record<number, Usage>>({});
  const usageRef = useRef(usage);
  const startChat = useCallback((chat?: SavedChat) => {
    usageRef.current = chat?.usage ?? {};
    setUsage(usageRef.current);
    savedHistory.current = chat?.messages ?? [];
    chatSource.current = chat?.source;
    setHistory(savedHistory.current);
    chatIdRef.current = chat?.id;
    setChatId(chat?.id);
    setError(undefined);
    setCanContinue(false);
    setUndoTo(undefined);
  }, []);
  useEffect(() => {
    startChat();
  }, [startChat, playerId]);

  // Every chat is kept, so a new data source or a new chat loses nothing.
  useEffect(() => {
    if (chatId == undefined || history === savedHistory.current) {
      return;
    }
    savedHistory.current = history;
    saveChat({
      id: chatId,
      title: chatTitle(history),
      source: chatSource.current,
      updatedAt: Date.now(),
      messages: history,
      usage: usageRef.current,
    }).catch((err: unknown) => {
      log.warn("Could not save the chat", err);
    });
  }, [chatId, history]);

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [history, running]);

  const send = useCallback(
    async (text: string) => {
      // The user's own server, or OpenRouter once logged in with a model to use.
      const target =
        endpoint != undefined
          ? { endpoint, model: endpoint.model }
          : apiKey != undefined && model != undefined
            ? { apiKey, model: model.id, zdrOnly }
            : undefined;
      if (target == undefined || text.trim() === "" || running) {
        return;
      }
      const controller = new AbortController();
      setAbort(controller);
      setError(undefined);
      setCanContinue(false);
      undoToRef.current = undefined;
      changesRef.current = 0;
      setUndoTo(undefined);
      setDraft("");
      setShowChats(false);
      if (chatId == undefined) {
        chatIdRef.current = randomUUID();
        setChatId(chatIdRef.current);
        chatSource.current = sourceName;
      }
      const next: ChatMessage[] = [...history, { role: "user", content: text.trim() }];
      setHistory(next);
      const startedAt = Date.now();
      try {
        const stopped = await runOpenRouter({
          ...(target.endpoint == undefined ? { ...target, sessionId: chatIdRef.current } : target),
          vision,
          tools,
          history: next,
          instructions,
          signal: controller.signal,
          onHistory: setHistory,
          onUsage: (used) => {
            const question = next.length - 1;
            usageRef.current = {
              ...usageRef.current,
              [question]: addUsage(usageRef.current[question], used),
            };
            setUsage(usageRef.current);
          },
        });
        // A Stop or a new data source ended it: the user knows, and a new chat shows no leftovers.
        if (!controller.signal.aborted) {
          answerFinished({ startedAt, notify, title: t("answerReady"), body: text.trim() });
          setError(stopped?.message);
          setCanContinue(stopped?.reason === "rounds");
        }
      } catch (err) {
        if (err instanceof AuthError) {
          // Back to the login, with the question kept for after it.
          setHistory(history);
          setDraft(text);
          setLogoutReason(err.message);
          void setApiKey(undefined);
        } else if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        setAbort(undefined);
        if (endpoint == undefined && model?.free === false) {
          setCreditChecks((count) => count + 1);
        }
      }
    },
    [
      apiKey,
      chatId,
      endpoint,
      history,
      instructions,
      model,
      notify,
      running,
      setApiKey,
      sourceName,
      t,
      tools,
      vision,
      zdrOnly,
    ],
  );
  const components = useMarkdownComponents(
    running
      ? undefined
      : (text) => {
          void send(text);
        },
  );

  const pickEndpoint = (picked: Endpoint) => {
    void setEndpointId(picked.id);
  };
  if (editing != undefined) {
    const current = editing === "new" ? undefined : editing;
    return (
      <EndpointForm
        initial={current}
        zdrOnly={zdrOnly}
        onCancel={() => {
          setEditing(undefined);
        }}
        onSave={(saved) => {
          void setEndpointsJson(
            JSON.stringify(
              current
                ? endpoints.map((e) => (e.id === saved.id ? saved : e))
                : [...endpoints, saved],
            ),
          );
          pickEndpoint(saved);
          setEditing(undefined);
        }}
        onDelete={
          current &&
          (() => {
            void setEndpointsJson(JSON.stringify(endpoints.filter((e) => e.id !== current.id)));
            if (endpointId === current.id) {
              void setEndpointId(undefined);
            }
            setEditing(undefined);
          })
        }
      />
    );
  }

  if (endpoint == undefined && apiKey == undefined) {
    return (
      <LoginForm
        reason={logoutReason}
        onKey={(key) => {
          setLogoutReason(undefined);
          void setApiKey(key);
        }}
        endpoints={usableEndpoints}
        onPickEndpoint={pickEndpoint}
        onAddEndpoint={() => {
          setEditing("new");
        }}
      />
    );
  }

  const suggestions = [t("suggestionOverview"), t("suggestionFastest"), t("suggestionErrors")];

  return (
    <Stack className={classes.root}>
      <Stack direction="row" alignItems="center" gap={0.5} className={classes.header}>
        {(allModels.length > 0 || endpoints.length > 0) && (
          <ModelPicker
            models={allModels}
            value={model}
            credit={credit}
            onChange={(picked) => {
              void setSavedModel(picked.id);
              void setEndpointId(undefined);
            }}
            endpoints={usableEndpoints}
            endpoint={endpoint}
            onPickEndpoint={pickEndpoint}
            onEditEndpoint={setEditing}
            zdrOnly={zdrOnly}
            onToggleZdr={() => {
              void setZdrOnly(!zdrOnly);
            }}
          />
        )}
        {endpoint == undefined && model?.free === false && credit != undefined && credit > 0 && (
          <Tooltip title={t("creditTooltip")}>
            <Typography variant="caption" color="text.secondary" noWrap>
              {t("creditLeft", { amount: credit.toFixed(2) })}
            </Typography>
          </Tooltip>
        )}
        <Tooltip title={t("newChat")}>
          <span>
            <IconButton
              size="small"
              aria-label={t("newChat")}
              disabled={running || (history.length === 0 && !showChats)}
              onClick={() => {
                startChat();
                setShowChats(false);
              }}
            >
              <AddCommentOutlinedIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title={t("savedChats")}>
          <span>
            <IconButton
              size="small"
              aria-label={t("savedChats")}
              aria-pressed={showChats}
              color={showChats ? "primary" : "default"}
              disabled={running}
              onClick={() => {
                setShowChats(!showChats);
              }}
            >
              <HistoryIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <InstructionsIndicator />
        <ChatMenu
          history={history}
          getDebugInfo={() =>
            debugInfo({
              server: endpoint ? "custom" : "openrouter",
              model: endpoint?.model ?? model?.id,
              zdrOnly,
              error,
              history,
            })
          }
          running={running}
          onAddServer={() => {
            setEditing("new");
          }}
          // OpenRouter's usage page and logout mean nothing for the user's own server.
          onLogout={
            endpoint == undefined
              ? () => {
                  void setApiKey(undefined);
                }
              : undefined
          }
        />
      </Stack>
      {showChats ? (
        <Stack className={classes.messages}>
          <SavedChats
            currentId={chatId}
            onOpen={(chat) => {
              startChat(chat);
              setShowChats(false);
            }}
            onDeleted={(id) => {
              // Sending again would save the deleted chat back. The chat open now, not at the
              // click: another may have been opened while the delete ran.
              if (id == undefined || id === chatIdRef.current) {
                startChat();
              }
            }}
          />
        </Stack>
      ) : (
        <Stack ref={scrollRef} className={classes.messages} gap={1.5}>
          {history.length === 0 && (
            <Stack gap={1}>
              <Typography variant="body2" color="text.secondary">
                {t("empty")}
              </Typography>
              {prompts.map((prompt, i) => (
                <Chip
                  key={`saved-${i}`}
                  label={prompt}
                  title={prompt}
                  color="primary"
                  variant="outlined"
                  size="small"
                  className={classes.chip}
                  onClick={() => void send(prompt)}
                  onDelete={() => {
                    savePrompts(prompts.filter((_, j) => j !== i));
                  }}
                />
              ))}
              {suggestions.map((suggestion) => (
                <Chip
                  key={suggestion}
                  label={suggestion}
                  variant="outlined"
                  size="small"
                  className={classes.chip}
                  onClick={() => void send(suggestion)}
                />
              ))}
            </Stack>
          )}
          <ChatHistory history={history} components={components} usage={usage} />
          {pending && <ApprovalCard pending={pending} />}
          {running && !pending && (
            <div className={classes.step} role="status">
              <CircularProgress size={12} color="inherit" className={classes.stepIcon} />
              <span>{t("thinking")}</span>
            </div>
          )}
          {!running && canUndo && (
            <Button
              size="small"
              color="inherit"
              startIcon={<UndoIcon fontSize="small" />}
              className={classes.undo}
              onClick={() => {
                const step = layoutActions
                  .getLayoutHistory()
                  .entries.findIndex((entry) => entry.data === undoTo);
                if (step >= 0) {
                  layoutActions.goToLayoutHistory(step);
                }
                setUndoTo(undefined);
              }}
            >
              {t("undoChanges")}
            </Button>
          )}
          {shownError != undefined && (
            <Alert
              severity="warning"
              variant="outlined"
              action={
                error == undefined ? (
                  <Button
                    color="inherit"
                    size="small"
                    onClick={() => {
                      setModelLoads((count) => count + 1);
                    }}
                  >
                    {t("retry")}
                  </Button>
                ) : (
                  canContinue && (
                    <Button
                      color="inherit"
                      size="small"
                      onClick={() => {
                        void send(t("continue"));
                      }}
                    >
                      {t("continue")}
                    </Button>
                  )
                )
              }
            >
              {shownError}
            </Alert>
          )}
        </Stack>
      )}
      <div className={classes.footer}>
        <TextField
          fullWidth
          multiline
          maxRows={8}
          size="small"
          placeholder={t("placeholder")}
          inputRef={inputRef}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send(draft);
            }
          }}
          slotProps={{
            input: {
              endAdornment: (
                <InputAdornment position="end">
                  {running ? (
                    <Tooltip title={t("stop")}>
                      <IconButton
                        size="small"
                        aria-label={t("stop")}
                        onClick={() => {
                          abort.abort();
                        }}
                      >
                        <StopIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  ) : (
                    <>
                      {draft.trim() !== "" && !prompts.includes(draft.trim()) && (
                        <Tooltip title={t("savePrompt")}>
                          <IconButton
                            size="small"
                            aria-label={t("savePrompt")}
                            onClick={() => {
                              savePrompts([...prompts, draft.trim()]);
                            }}
                          >
                            <BookmarkAddOutlinedIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      <IconButton
                        size="small"
                        color="primary"
                        aria-label={t("send")}
                        disabled={
                          draft.trim() === "" || (endpoint == undefined && model == undefined)
                        }
                        onClick={() => void send(draft)}
                      >
                        <ArrowUpwardIcon fontSize="small" />
                      </IconButton>
                    </>
                  )}
                </InputAdornment>
              ),
            },
          }}
        />
      </div>
    </Stack>
  );
}
