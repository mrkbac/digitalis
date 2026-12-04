// SPDX-License-Identifier: MPL-2.0

import { add, fromSec } from "@foxglove/rostime";
import LogoutIcon from "@mui/icons-material/Logout";
import {
  Alert,
  Button,
  Chip,
  IconButton,
  LinearProgress,
  Link,
  MenuItem,
  Select,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { ReactElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Markdown, { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { makeStyles } from "tss-react/mui";

import {
  MessagePipelineContext,
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@lichtblick/suite-base/components/MessagePipeline";
import Stack from "@lichtblick/suite-base/components/Stack";
import { useAppConfigurationValue } from "@lichtblick/suite-base/hooks/useAppConfigurationValue";

import {
  AuthError,
  ChatMessage,
  ChatModel,
  listFreeToolModels,
  login,
  runOpenRouter,
  ToolCall,
} from "./openrouter";
import { createAgentTools } from "./tools";

const MODEL_SETTING = "agent.model";
/** The user's OpenRouter key, kept so a reload stays logged in; logging out deletes it. */
const KEY_SETTING = "agent.openRouterKey";

const useStyles = makeStyles()((theme) => ({
  root: { height: "100%", minHeight: 0 },
  messages: { flex: 1, overflowY: "auto", padding: theme.spacing(1.5), minHeight: 0 },
  user: {
    alignSelf: "flex-end",
    maxWidth: "85%",
    padding: theme.spacing(0.75, 1.25),
    borderRadius: theme.spacing(1.5),
    backgroundColor: theme.palette.action.selected,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  answer: {
    overflowWrap: "anywhere",
    "& p": { margin: theme.spacing(0.5, 0) },
    "& ul, & ol": { margin: theme.spacing(0.5, 0), paddingLeft: theme.spacing(2.5) },
    "& pre": { overflowX: "auto", fontSize: theme.typography.caption.fontSize },
    "& table": { borderCollapse: "collapse", fontSize: theme.typography.caption.fontSize },
    "& td, & th": {
      border: `1px solid ${theme.palette.divider}`,
      padding: theme.spacing(0.25, 0.75),
    },
  },
  footer: { padding: theme.spacing(1), borderTop: `1px solid ${theme.palette.divider}` },
  seekLink: { verticalAlign: "baseline" },
  chip: { alignSelf: "flex-start", maxWidth: "100%" },
  pending: { opacity: 0.6 },
  modelSelect: { fontSize: theme.typography.body2.fontSize, minWidth: 0 },
  toolInput: { margin: 0, whiteSpace: "pre-wrap", maxHeight: 300, overflow: "auto" },
}));

/** "#t=12.3" links from the agent seek the player there. */
function useMarkdownComponents(): Components {
  const { classes } = useStyles();
  const seekPlayback = useMessagePipeline((ctx: MessagePipelineContext) => ctx.seekPlayback);
  const startTime = useMessagePipeline(
    (ctx: MessagePipelineContext) => ctx.playerState.activeData?.startTime,
  );
  return useMemo(
    () => ({
      a: ({ href, children }) => {
        const seconds = href?.startsWith("#t=") === true ? Number(href.slice(3)) : NaN;
        if (Number.isFinite(seconds) && seekPlayback && startTime) {
          return (
            <Link
              component="button"
              variant="inherit"
              className={classes.seekLink}
              onClick={() => {
                seekPlayback(add(startTime, fromSec(seconds)));
              }}
            >
              {children}
            </Link>
          );
        }
        return (
          <Link href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </Link>
        );
      },
    }),
    [classes.seekLink, seekPlayback, startTime],
  );
}

function LoginForm({
  onKey,
  reason,
}: {
  onKey: (key: string) => void;
  /** Why the user is logged out, e.g. an expired key */
  reason: string | undefined;
}): ReactElement {
  const { t } = useTranslation("agentChat");
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState(reason);
  const [waiting, setWaiting] = useState(false);
  // The app can't see the login window close, so the button stays clickable: a new click starts
  // over and the older attempt's outcome is ignored.
  const attempt = useRef(0);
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
    </Stack>
  );
}

/** One tool call as a chip: what it read, with the arguments on hover. */
function ToolChip({ call, result }: { call: ToolCall; result: string | undefined }): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes, cx } = useStyles();
  let input: Record<string, unknown> = {};
  try {
    input = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
  } catch {
    // shown raw below
  }
  const subject = typeof input.path === "string" ? ` ${input.path}` : "";
  const failed = result?.startsWith("Error: ") === true;
  return (
    <Tooltip
      title={
        <pre className={classes.toolInput}>
          {call.function.arguments}
          {failed ? `\n${t("toolFailed")}: ${result}` : ""}
        </pre>
      }
    >
      <Chip
        size="small"
        variant="outlined"
        color={failed ? "error" : "default"}
        label={`${call.function.name}${subject}`}
        className={cx(classes.chip, { [classes.pending]: result == undefined })}
      />
    </Tooltip>
  );
}

function ChatHistory({
  history,
  components,
}: {
  history: ChatMessage[];
  components: Components;
}): ReactElement[] {
  const { classes } = useStyles();
  const results = new Map<string, string>();
  for (const message of history) {
    if (message.role === "tool") {
      results.set(message.tool_call_id, message.content);
    }
  }
  return history.flatMap((message, i) => {
    switch (message.role) {
      case "user":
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
                  <Markdown remarkPlugins={[remarkGfm]} components={components}>
                    {message.content}
                  </Markdown>
                </div>,
              ]
            : []),
          ...(message.tool_calls ?? []).map((call) => (
            <ToolChip key={call.id} call={call} result={results.get(call.id)} />
          )),
        ];
      default:
        return [];
    }
  });
}

export default function AgentChat(): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes } = useStyles();
  const [apiKey, setApiKey] = useAppConfigurationValue<string>(KEY_SETTING);
  const [logoutReason, setLogoutReason] = useState<string | undefined>();
  const [savedModel, setSavedModel] = useAppConfigurationValue<string>(MODEL_SETTING);
  const [models, setModels] = useState<ChatModel[]>([]);
  const model = models.find((candidate) => candidate.id === savedModel) ?? models[0];
  const getPipeline = useMessagePipelineGetter();
  const tools = useMemo(() => createAgentTools(getPipeline), [getPipeline]);
  const components = useMarkdownComponents();

  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [abort, setAbort] = useState<AbortController | undefined>();
  const running = abort != undefined;

  useEffect(() => {
    listFreeToolModels()
      .then(setModels)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : String(err));
      });
  }, []);

  // Stop a running chat when the sidebar closes.
  useEffect(() => () => abort?.abort(), [abort]);

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [history, running]);

  const send = useCallback(
    async (text: string) => {
      if (apiKey == undefined || model == undefined || text.trim() === "" || running) {
        return;
      }
      const controller = new AbortController();
      setAbort(controller);
      setError(undefined);
      setDraft("");
      const next: ChatMessage[] = [...history, { role: "user", content: text.trim() }];
      setHistory(next);
      try {
        setError(
          await runOpenRouter({
            apiKey,
            model: model.id,
            tools,
            history: next,
            signal: controller.signal,
            onHistory: setHistory,
          }),
        );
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
      }
    },
    [apiKey, history, model, running, setApiKey, tools],
  );

  if (apiKey == undefined) {
    return (
      <LoginForm
        reason={logoutReason}
        onKey={(key) => {
          setLogoutReason(undefined);
          void setApiKey(key);
        }}
      />
    );
  }

  const suggestions = [t("suggestionOverview"), t("suggestionFastest"), t("suggestionErrors")];

  return (
    <Stack className={classes.root}>
      <Stack direction="row" alignItems="center" gap={1} paddingX={1.5} paddingY={1}>
        <Select
          size="small"
          variant="standard"
          disableUnderline
          value={model?.id ?? ""}
          aria-label={t("model")}
          onChange={(event) => void setSavedModel(event.target.value)}
          className={classes.modelSelect}
        >
          {models.map((candidate) => (
            <MenuItem key={candidate.id} value={candidate.id}>
              {candidate.name}
            </MenuItem>
          ))}
        </Select>
        <Stack flex="auto" />
        <Button
          size="small"
          disabled={running || history.length === 0}
          onClick={() => {
            setHistory([]);
            setError(undefined);
          }}
        >
          {t("newChat")}
        </Button>
        <Tooltip title={t("logout")}>
          <IconButton
            size="small"
            disabled={running}
            onClick={() => {
              void setApiKey(undefined);
            }}
          >
            <LogoutIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>
      <Stack ref={scrollRef} className={classes.messages} gap={1}>
        {history.length === 0 && (
          <Stack gap={1}>
            <Typography variant="body2" color="text.secondary">
              {t("empty")}
            </Typography>
            {suggestions.map((suggestion) => (
              <Chip
                key={suggestion}
                label={suggestion}
                variant="outlined"
                className={classes.chip}
                onClick={() => void send(suggestion)}
              />
            ))}
          </Stack>
        )}
        <ChatHistory history={history} components={components} />
        {running && <LinearProgress />}
        {error != undefined && <Alert severity="warning">{error}</Alert>}
      </Stack>
      <Stack direction="row" gap={1} alignItems="flex-end" className={classes.footer}>
        <TextField
          fullWidth
          multiline
          maxRows={8}
          size="small"
          placeholder={t("placeholder")}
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
        />
        {running ? (
          <Button
            variant="outlined"
            color="inherit"
            onClick={() => {
              abort.abort();
            }}
          >
            {t("stop")}
          </Button>
        ) : (
          <Button
            variant="contained"
            disabled={draft.trim() === "" || model == undefined}
            onClick={() => void send(draft)}
          >
            {t("send")}
          </Button>
        )}
      </Stack>
    </Stack>
  );
}
