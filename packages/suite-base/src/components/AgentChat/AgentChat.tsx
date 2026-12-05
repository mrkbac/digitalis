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

import { ApprovalCard, useApprovedTools } from "./Approval";
import { ChatHistory, ChatScroller, useMarkdownComponents } from "./ChatHistory";
import { ChatMenu } from "./ChatMenu";
import { Composer } from "./Composer";
import { EndpointForm } from "./EndpointForm";
import { LoginForm } from "./LoginForm";
import { ModelPicker } from "./ModelPicker";
import { SavedChats } from "./SavedChats";
import { useAgentStatus } from "./agentStatus";
import {
  addVersion,
  appendTurn,
  chatTitle,
  saveChat,
  SavedChat,
  shownMessages,
  shownTurns,
  showVersion,
  Thread,
  threadFrom,
  updateLastTurn,
} from "./chatStore";
import { debugInfo } from "./debugInfo";
import { Endpoint, isLocalEndpoint, parseEndpoints } from "./endpoints";
import { defaultModel, listToolModels, ModelInfo } from "./models";
import { addUsage, AuthError, getSpendable, runOpenRouter } from "./openrouter";
import { emptyQueue, interrupt, takeNext } from "./queue";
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

  // Every question with its versions. A ref too, so a running answer adds to the latest.
  const [thread, setThread] = useState<Thread | undefined>();
  const threadRef = useRef(thread);
  const changeThread = useCallback((next: Thread | undefined) => {
    threadRef.current = next;
    setThread(next);
  }, []);
  // The versions shown, with what each answer used by its question's index
  const { messages: history, usage } = useMemo(() => shownMessages(thread), [thread]);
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
  /** Questions asked while the agent answers */
  const [queue, setQueue] = useState(emptyQueue);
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
      // Added to what the user typed already, which a panel's menu must not throw away.
      setDraft((typed) => (typed.trim() === "" ? askedDraft : `${typed.trimEnd()}\n${askedDraft}`));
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
  // The chat as last saved or opened: opening a chat must not save it again, which would move
  // it to the top and bring it back if it was just deleted.
  const savedThread = useRef<Thread | undefined>(undefined);
  // The data source a chat is about: kept from when it started, also when it's opened later.
  const chatSource = useRef<string | undefined>(undefined);
  const startChat = useCallback(
    (chat?: SavedChat) => {
      savedThread.current = chat && (chat.thread ?? threadFrom(chat.messages, chat.usage));
      chatSource.current = chat?.source;
      changeThread(savedThread.current);
      chatIdRef.current = chat?.id;
      setChatId(chat?.id);
      setError(undefined);
      setCanContinue(false);
      setUndoTo(undefined);
      setQueue(emptyQueue);
    },
    [changeThread],
  );
  useEffect(() => {
    startChat();
  }, [startChat, playerId]);

  // Every chat is kept, so a new data source or a new chat loses nothing.
  useEffect(() => {
    // The messages shown are the thread's own objects, which the store keeps only once.
    // Not a streaming answer's every frame: only once its messages settle, which sets their time.
    if (chatId == undefined || thread === savedThread.current || history.at(-1)?.at == undefined) {
      return;
    }
    savedThread.current = thread;
    saveChat({
      id: chatId,
      title: chatTitle(history),
      source: chatSource.current,
      updatedAt: Date.now(),
      messages: history,
      usage,
      thread,
    }).catch((err: unknown) => {
      log.warn("Could not save the chat", err);
    });
  }, [chatId, thread, history, usage]);

  const send = useCallback(
    /** Ask `text` as a new question, or as a new version of the question at `versionOf` */
    async (text: string, versionOf?: number) => {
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
      setQueue((queued) => ({ ...queued, ended: false }));
      setError(undefined);
      setCanContinue(false);
      undoToRef.current = undefined;
      changesRef.current = 0;
      setUndoTo(undefined);
      // Not what the user is typing meanwhile, when a queued question goes out.
      setDraft((typed) => (typed.trim() === text.trim() ? "" : typed));
      setShowChats(false);
      if (chatId == undefined) {
        chatIdRef.current = randomUUID();
        setChatId(chatIdRef.current);
        chatSource.current = sourceName;
      }
      const before = threadRef.current;
      // A new version keeps the images the user attached to the question it replaces.
      const replaced = versionOf == undefined ? undefined : shownTurns(before)[versionOf]?.turn;
      const attached = replaced?.messages[1];
      const turn = {
        messages: [
          { role: "user" as const, content: text.trim(), at: Date.now() },
          ...(attached?.role === "user" && Array.isArray(attached.content) ? [attached] : []),
        ],
      };
      changeThread(
        versionOf == undefined || before == undefined
          ? appendTurn(before, turn)
          : addVersion(before, versionOf, turn),
      );
      const next = shownMessages(threadRef.current).messages;
      // The answer goes into the latest turn, also after a stop, but never into a chat opened since.
      const chat = chatIdRef.current;
      const answer = (change: Parameters<typeof updateLastTurn>[1]) => {
        if (chatIdRef.current === chat && threadRef.current != undefined) {
          changeThread(updateLastTurn(threadRef.current, change));
        }
      };
      try {
        const stopped = await runOpenRouter({
          ...(target.endpoint == undefined ? { ...target, sessionId: chatIdRef.current } : target),
          vision,
          tools,
          history: next,
          signal: controller.signal,
          onHistory: (messages) => {
            answer((last) => ({
              ...last,
              messages: messages.slice(next.length - turn.messages.length),
            }));
          },
          onUsage: (used) => {
            answer((last) => ({ ...last, usage: addUsage(last.usage, used) }));
          },
        });
        // A Stop or a new data source ended it: the user knows, and a new chat shows no leftovers.
        if (!controller.signal.aborted) {
          setError(stopped?.message);
          setCanContinue(stopped?.reason === "rounds");
          // Only an answer that ended normally sends what was queued meanwhile.
          setQueue((queued) => ({ ...queued, ended: stopped == undefined }));
        }
      } catch (err) {
        if (err instanceof AuthError) {
          // Back to the login, with the question kept for after it.
          // What it used is counted again when the question is asked after logging in.
          changeThread(before);
          // Added to what the user typed meanwhile, which must not be lost.
          setDraft((typed) => (typed.trim() === "" ? text : `${text}\n${typed}`));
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
      changeThread,
      chatId,
      endpoint,
      model,
      running,
      setApiKey,
      sourceName,
      tools,
      vision,
      zdrOnly,
    ],
  );

  const canSend = endpoint != undefined || model != undefined;
  // Once the agent is idle: a message sent now, or the queue, one question per turn.
  useEffect(() => {
    const next = running || !canSend ? undefined : takeNext(queue);
    if (next != undefined) {
      setQueue(next.rest);
      void send(next.text);
    }
  }, [canSend, queue, running, send]);
  /** Send `text` at once: stops a running answer, keeping what it said, then asks it */
  const sendNow = (text: string) => {
    setQueue((queued) => interrupt(queued, text));
    abort?.abort();
  };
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

  const questions = history.filter(
    (m) => m.role === "user" && typeof m.content === "string",
  ).length;
  const lastMessage = history.at(-1);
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
        <ChatScroller
          className={classes.messages}
          busy={running}
          pinKey={`${chatId ?? ""}:${questions}`}
        >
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
          <ChatHistory
            history={history}
            components={components}
            usage={usage}
            running={running}
            versions={shownTurns(thread)}
            onAskAgain={(depth, text) => void send(text, depth)}
            onShowVersion={(depth, shown) => {
              if (thread != undefined) {
                changeThread(showVersion(thread, depth, shown));
                // The error and changes belong to the version shown before.
                setError(undefined);
                setCanContinue(false);
                setUndoTo(undefined);
              }
            }}
          />
          {pending && <ApprovalCard pending={pending} />}
          {/* Until the reply starts arriving; then the answer shows its own progress. */}
          {running && !pending && lastMessage?.role === "user" && (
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
        </ChatScroller>
      )}
      <Composer
        draft={draft}
        onDraftChange={setDraft}
        onSend={(text) => void send(text)}
        queued={queue.messages}
        onQueue={(text) => {
          setQueue((queued) => ({ ...queued, messages: [...queued.messages, text.trim()] }));
          setDraft("");
        }}
        onRemoveQueued={(index) => {
          setQueue((queued) => ({
            ...queued,
            messages: queued.messages.filter((_, i) => i !== index),
          }));
        }}
        onSendNow={sendNow}
        onStop={
          abort
            ? () => {
                abort.abort();
              }
            : undefined
        }
        canSend={canSend}
        prompts={prompts}
        onSavePrompt={(prompt) => {
          savePrompts([...prompts, prompt]);
        }}
        inputRef={inputRef}
      />
    </Stack>
  );
}
