// SPDX-License-Identifier: MPL-2.0

import type Anthropic from "@anthropic-ai/sdk";
import { add, fromSec } from "@foxglove/rostime";
import KeyOffIcon from "@mui/icons-material/KeyOff";
import {
  Alert,
  Button,
  Chip,
  IconButton,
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

import { CHAT_MODELS, runClaude, Usage } from "./claude";
import { createAgentTools } from "./tools";

const API_KEY_SETTING = "agent.anthropicApiKey";
const MODEL_SETTING = "agent.model";

type History = Anthropic.Beta.BetaMessageParam[];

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
  modelSelect: { fontSize: theme.typography.body2.fontSize },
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

function ApiKeyForm({ onSave }: { onSave: (key: string) => void }): ReactElement {
  const { t } = useTranslation("agentChat");
  const [key, setKey] = useState("");
  return (
    <Stack gap={1.5} padding={2}>
      <TextField
        label={t("apiKey")}
        type="password"
        size="small"
        autoComplete="off"
        value={key}
        onChange={(event) => {
          setKey(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && key.trim() !== "") {
            onSave(key.trim());
          }
        }}
      />
      <Typography variant="body2" color="text.secondary">
        {t("apiKeyHelp")}{" "}
        <Link href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">
          {t("getKey")}
        </Link>
      </Typography>
      <Button
        variant="contained"
        disabled={key.trim() === ""}
        onClick={() => {
          onSave(key.trim());
        }}
      >
        {t("saveKey")}
      </Button>
    </Stack>
  );
}

/** One tool call as a chip: what it did, with the input on hover. */
function ToolChip({
  use,
  result,
}: {
  use: Anthropic.Beta.BetaToolUseBlock | Anthropic.Beta.BetaToolUseBlockParam;
  result: Anthropic.Beta.BetaToolResultBlockParam | undefined;
}): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes, cx } = useStyles();
  const input = use.input as Record<string, unknown> | undefined;
  const subject = typeof input?.path === "string" ? ` ${input.path}` : "";
  const failed = result?.is_error === true;
  const resultText = typeof result?.content === "string" ? result.content : "";
  return (
    <Tooltip
      title={
        <pre style={{ margin: 0, whiteSpace: "pre-wrap", maxHeight: 300, overflow: "auto" }}>
          {JSON.stringify(use.input, undefined, 1)}
          {failed ? `\n${t("toolFailed")}: ${resultText}` : ""}
        </pre>
      }
    >
      <Chip
        size="small"
        variant="outlined"
        color={failed ? "error" : "default"}
        label={`${use.name}${subject}`}
        className={cx(classes.chip, { [classes.pending]: !result })}
      />
    </Tooltip>
  );
}

function ChatHistory({ history, components }: { history: History; components: Components }) {
  const { classes } = useStyles();
  const results = new Map<string, Anthropic.Beta.BetaToolResultBlockParam>();
  for (const message of history) {
    if (Array.isArray(message.content)) {
      for (const block of message.content) {
        if (block.type === "tool_result") {
          results.set(block.tool_use_id, block);
        }
      }
    }
  }
  return history.flatMap((message, i) => {
    if (typeof message.content === "string") {
      return message.role === "user"
        ? [
            <div key={i} className={classes.user}>
              {message.content}
            </div>,
          ]
        : [];
    }
    return (message.content ?? []).flatMap((block, j) => {
      const key = `${i}-${j}`;
      if (block.type === "text" && message.role === "assistant") {
        return [
          <div key={key} className={classes.answer}>
            <Markdown remarkPlugins={[remarkGfm]} components={components}>
              {block.text}
            </Markdown>
          </div>,
        ];
      }
      if (block.type === "tool_use") {
        return [<ToolChip key={key} use={block} result={results.get(block.id)} />];
      }
      return [];
    });
  });
}

export default function AgentChat(): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes } = useStyles();
  const [apiKey, setApiKey] = useAppConfigurationValue<string>(API_KEY_SETTING);
  const [modelId, setModelId] = useAppConfigurationValue<string>(MODEL_SETTING);
  const model = CHAT_MODELS.find((candidate) => candidate.id === modelId) ?? CHAT_MODELS[0]!;
  const getPipeline = useMessagePipelineGetter();
  const tools = useMemo(() => createAgentTools(getPipeline), [getPipeline]);
  const components = useMarkdownComponents();

  const [history, setHistory] = useState<History>([]);
  const [streamingText, setStreamingText] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [usage, setUsage] = useState<Usage>({ inputTokens: 0, outputTokens: 0, costUsd: 0 });
  const [abort, setAbort] = useState<AbortController | undefined>();
  const running = abort != undefined;

  // Stop a running chat when the sidebar closes.
  useEffect(() => () => abort?.abort(), [abort]);

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [history, streamingText]);

  const send = useCallback(
    async (text: string) => {
      if (apiKey == undefined || text.trim() === "" || running) {
        return;
      }
      const controller = new AbortController();
      setAbort(controller);
      setError(undefined);
      setDraft("");
      const next: History = [...history, { role: "user", content: text.trim() }];
      setHistory(next);
      try {
        const stopped = await runClaude({
          apiKey,
          model,
          tools,
          history: next,
          signal: controller.signal,
          onText: setStreamingText,
          onHistory: setHistory,
          onUsage: (turn) => {
            setUsage((total) => ({
              inputTokens: total.inputTokens + turn.inputTokens,
              outputTokens: total.outputTokens + turn.outputTokens,
              costUsd: total.costUsd + turn.costUsd,
            }));
          },
        });
        setError(stopped);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        setStreamingText("");
        setAbort(undefined);
      }
    },
    [apiKey, history, model, running, tools],
  );

  if (apiKey == undefined) {
    return <ApiKeyForm onSave={(key) => void setApiKey(key)} />;
  }

  const suggestions = [t("suggestionOverview"), t("suggestionFastest"), t("suggestionErrors")];

  return (
    <Stack className={classes.root}>
      <Stack direction="row" alignItems="center" gap={1} paddingX={1.5} paddingY={1}>
        <Select
          size="small"
          variant="standard"
          disableUnderline
          value={model.id}
          aria-label={t("model")}
          onChange={(event) => void setModelId(event.target.value)}
          className={classes.modelSelect}
        >
          {CHAT_MODELS.map((candidate) => (
            <MenuItem key={candidate.id} value={candidate.id}>
              {candidate.label}
            </MenuItem>
          ))}
        </Select>
        <Stack flex="auto" />
        {usage.costUsd > 0 && (
          <Tooltip
            title={t("usageTooltip", {
              tokens: (usage.inputTokens + usage.outputTokens).toLocaleString(),
            })}
          >
            <Typography variant="caption" color="text.secondary" noWrap>
              ${usage.costUsd.toFixed(usage.costUsd < 1 ? 3 : 2)}
            </Typography>
          </Tooltip>
        )}
        <Button
          size="small"
          disabled={running || history.length === 0}
          onClick={() => {
            setHistory([]);
            setError(undefined);
            setUsage({ inputTokens: 0, outputTokens: 0, costUsd: 0 });
          }}
        >
          {t("newChat")}
        </Button>
        <Tooltip title={t("forgetKey")}>
          <IconButton size="small" disabled={running} onClick={() => void setApiKey(undefined)}>
            <KeyOffIcon fontSize="small" />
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
        {streamingText !== "" && (
          <div className={classes.answer}>
            <Markdown remarkPlugins={[remarkGfm]} components={components}>
              {streamingText}
            </Markdown>
          </div>
        )}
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
            disabled={draft.trim() === ""}
            onClick={() => void send(draft)}
          >
            {t("send")}
          </Button>
        )}
      </Stack>
    </Stack>
  );
}
