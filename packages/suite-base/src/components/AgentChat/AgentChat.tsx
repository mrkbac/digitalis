// SPDX-License-Identifier: MPL-2.0

import AddCommentOutlinedIcon from "@mui/icons-material/AddCommentOutlined";
import HistoryIcon from "@mui/icons-material/History";
import UndoIcon from "@mui/icons-material/Undo";
import {
  Alert,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  Tooltip,
  Typography,
} from "@mui/material";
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
import { makeStyles } from "tss-react/mui";

import Logger from "@lichtblick/log";
import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@lichtblick/suite-base/components/MessagePipeline";
import Stack from "@lichtblick/suite-base/components/Stack";
import { useCurrentLayoutActions } from "@lichtblick/suite-base/context/CurrentLayoutContext";
import { LayoutData } from "@lichtblick/suite-base/context/CurrentLayoutContext/actions";
import { useAppConfigurationValue } from "@lichtblick/suite-base/hooks/useAppConfigurationValue";
import { HISTORY_LIMIT } from "@lichtblick/suite-base/providers/CurrentLayoutProvider/layoutHistory";
import { randomUUID } from "@lichtblick/suite-base/util/randomUUID";

import { InstructionsIndicator, NOTIFY_SETTING, useAgentInstructions } from "./AgentSettings";
import { ApprovalCard, useApprovedTools } from "./Approval";
import { ChatHistory, useMarkdownComponents } from "./ChatHistory";
import { ChatMenu } from "./ChatMenu";
import { Composer } from "./Composer";
import { EndpointForm } from "./EndpointForm";
import { LoginForm } from "./LoginForm";
import { ModelPicker } from "./ModelPicker";
import { SavedChats } from "./SavedChats";
import { answerFinished, useAgentStatus } from "./agentStatus";
import { chatTitle, saveChat, SavedChat } from "./chatStore";
import { debugInfo } from "./debugInfo";
import { Endpoint, isLocalEndpoint, parseEndpoints } from "./endpoints";
import { defaultModel, listToolModels, ModelInfo } from "./models";
import { addUsage, AuthError, ChatMessage, getSpendable, runOpenRouter, Usage } from "./openrouter";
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
  stepIcon: { fontSize: 14, flex: "none" },
  chip: { alignSelf: "flex-start", maxWidth: "100%" },
}));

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
  /** Images attached to the next question, as data URLs */
  const [images, setImages] = useState<string[]>([]);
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
  // The focus shortcut: the sidebar opens on it, so wait a frame for the box to show.
  const focusRequest = useAgentStatus((state) => state.focusRequest);
  useEffect(() => {
    if (focusRequest > 0) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [focusRequest]);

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
    async (text: string, attached: string[] = []) => {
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
      setImages([]);
      setShowChats(false);
      if (chatId == undefined) {
        chatIdRef.current = randomUUID();
        setChatId(chatIdRef.current);
        chatSource.current = sourceName;
      }
      // Attached images follow the question as their own message, like the agent's screenshots.
      const next: ChatMessage[] = [
        ...history,
        { role: "user", content: text.trim() },
        ...(attached.length > 0
          ? [
              {
                role: "user" as const,
                content: attached.map((url) => ({
                  type: "image_url" as const,
                  image_url: { url },
                })),
              },
            ]
          : []),
      ];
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
            const question = history.length;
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
          setImages(attached);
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
  const lastQuestion = history.findLast(
    (message): message is ChatMessage & { content: string } =>
      message.role === "user" && typeof message.content === "string",
  )?.content;
  // How full the context is, from the latest question's last request.
  const latestUsage = Object.entries(usage).sort(([a], [b]) => Number(b) - Number(a))[0]?.[1];
  const contextTokens = latestUsage?.contextTokens;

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
          credit={endpoint == undefined ? credit : undefined}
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
      <Composer
        draft={draft}
        onDraftChange={setDraft}
        onSend={(text) => void send(text, vision ? images : [])}
        onStop={
          abort
            ? () => {
                abort.abort();
              }
            : undefined
        }
        canSend={endpoint != undefined || model != undefined}
        prompts={prompts}
        onSavePrompt={(prompt) => {
          savePrompts([...prompts, prompt]);
        }}
        onDeletePrompt={(prompt) => {
          savePrompts(prompts.filter((saved) => saved !== prompt));
        }}
        inputRef={inputRef}
        lastQuestion={lastQuestion}
        images={vision ? images : []}
        onImagesChange={vision ? setImages : undefined}
        context={
          contextTokens != undefined && endpoint == undefined && model != undefined
            ? { used: contextTokens, limit: model.contextLength }
            : undefined
        }
        onNewChat={() => {
          startChat();
          setShowChats(false);
        }}
      />
    </Stack>
  );
}
