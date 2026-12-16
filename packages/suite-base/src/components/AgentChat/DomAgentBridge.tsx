// SPDX-License-Identifier: MPL-2.0

import { Button, Paper, Portal } from "@mui/material";
import { KeyboardEvent, ReactElement, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import Stack from "@digitalis/suite-base/components/Stack";
import { fontMonospace } from "@digitalis/theme";

import { BrowserAgentApi, CALL_TEXT_MAX_CHARS, cutText } from "./WebMcp";

/**
 * The agent tools behind a textarea, a button and a `<pre>`, for browser agents that click and
 * fill the page but whose scripts run apart from it (so `window.digitalisTools` is out of reach).
 * Every request goes through `window.digitalisTools`, so validation and approvals are the same.
 */

type Failure = { code: string; message: string };
export type DomResult = { index: number } & (
  | { ok: true; data: unknown; image?: string }
  | { ok: false; error: Failure }
);
type Outcome = { result: DomResult; src?: string };

export type DomRequest = { id: string } & (
  | { request: Record<string, unknown> }
  | { error: Failure }
);

let requestCount = 0;

/** The request in `text`, with its id (made up when it has none) */
export function parseDomRequest(text: string): DomRequest {
  let request: unknown;
  try {
    request = JSON.parse(text);
  } catch (err) {
    return {
      id: `r${++requestCount}`,
      error: {
        code: "invalid_json",
        message: `${err instanceof Error ? err.message : String(err)}. Send one JSON object, e.g. {"method":"list"}.`,
      },
    };
  }
  if (request == undefined || typeof request !== "object" || Array.isArray(request)) {
    return {
      id: `r${++requestCount}`,
      error: {
        code: "invalid_request",
        message: 'Send one JSON object, e.g. {"method":"list"}.',
      },
    };
  }
  const { id } = request as { id?: unknown };
  return {
    id: typeof id === "string" || typeof id === "number" ? String(id) : `r${++requestCount}`,
    request: request as Record<string, unknown>,
  };
}

const fail = (index: number, code: string, message: string): Outcome => ({
  result: { index, ok: false, error: { code, message } },
});

async function callTool(
  api: BrowserAgentApi,
  index: number,
  { name, input = {}, maxChars = CALL_TEXT_MAX_CHARS }: Record<string, unknown>,
): Promise<Outcome> {
  if (typeof name !== "string") {
    return fail(index, "invalid_request", 'A call needs "name": a tool from {"method":"list"}.');
  }
  if (input == undefined || typeof input !== "object" || Array.isArray(input)) {
    return fail(index, "invalid_input", '"input" must be a JSON object.');
  }
  let output: {
    content: {
      type: string;
      text?: string;
      data?: string;
      mimeType?: string;
    }[];
  };
  let isError: boolean | undefined;
  try {
    ({ isError, ...output } = (await api.call(name, input as Record<string, unknown>)) as {
      content: [];
      isError?: boolean;
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const known = (api.list() as { name: string }[]).some((tool) => tool.name === name);
    return fail(
      index,
      known ? "failed" : "unknown_tool",
      message.replace("list()", '{"method":"list"}'),
    );
  }
  const text = cutText(
    output.content.flatMap((part) => (part.type === "text" ? [part.text ?? ""] : [])).join("\n"),
    typeof maxChars === "number" ? maxChars : CALL_TEXT_MAX_CHARS,
  );
  if (isError === true) {
    return fail(index, "tool_error", text.replace(/^Error: /, ""));
  }
  const image = output.content.find((part) => part.type === "image");
  return image
    ? {
        result: {
          index,
          ok: true,
          data: text,
          image: `#digitalis-agent-image-${index}`,
        },
        src: `data:${image.mimeType};base64,${image.data}`,
      }
    : { result: { index, ok: true, data: text } };
}

async function runMethod(
  api: BrowserAgentApi,
  request: Record<string, unknown>,
): Promise<Outcome[]> {
  try {
    switch (request.method) {
      case "help":
        return [{ result: { index: 0, ok: true, data: api.help() } }];
      case "status":
        return [{ result: { index: 0, ok: true, data: api.status() } }];
      case "list":
        if (request.name != undefined && typeof request.name !== "string") {
          return [fail(0, "invalid_request", '"name" must be a string.')];
        }
        return [
          {
            result: {
              index: 0,
              ok: true,
              data: api.list(request.name ?? undefined),
            },
          },
        ];
      case "call":
        return [await callTool(api, 0, request)];
      case "batch": {
        if (!Array.isArray(request.commands)) {
          return [
            fail(0, "invalid_request", 'A batch needs "commands": [{"name":…,"input":{…}}].'),
          ];
        }
        const outcomes: Outcome[] = [];
        // In order: a later command often depends on an earlier one (open a source, then read it).
        for (const [index, command] of (request.commands as unknown[]).entries()) {
          const outcome =
            command != undefined && typeof command === "object"
              ? await callTool(api, index, command as Record<string, unknown>)
              : fail(index, "invalid_request", 'Each command is {"name":…,"input":{…}}.');
          outcomes.push(outcome);
          if (!outcome.result.ok && request.stopOnError === true) {
            break;
          }
        }
        return outcomes;
      }
      default:
        return [
          fail(
            0,
            "unknown_method",
            `"method" must be one of help, status, list, call or batch, not ${JSON.stringify(request.method)}.`,
          ),
        ];
    }
  } catch (err) {
    // list(name) for a tool that isn't there
    return [
      fail(
        0,
        "unknown_tool",
        (err instanceof Error ? err.message : String(err)).replace("list()", '{"method":"list"}'),
      ),
    ];
  }
}

export type DomResponse = {
  text: string;
  status: "done" | "error";
  images: { id: string; src: string }[];
};

/** Runs a parsed request: the response as compact JSON text, and the images it shows apart */
export async function runDomRequest(
  api: BrowserAgentApi,
  parsed: DomRequest,
): Promise<DomResponse> {
  const start = performance.now();
  const outcomes =
    "error" in parsed
      ? [{ result: { index: 0, ok: false as const, error: parsed.error } }]
      : await runMethod(api, parsed.request);
  const status: DomResponse["status"] = outcomes.every(({ result }) => result.ok)
    ? "done"
    : "error";
  return {
    status,
    text:
      JSON.stringify({
        id: parsed.id,
        status,
        durationMs: Math.round(performance.now() - start),
        results: outcomes.map(({ result }) => result),
      }) ?? "",
    images: outcomes.flatMap(({ result, src }) =>
      result.ok && result.image != undefined && src != undefined
        ? [{ id: result.image.slice(1), src }]
        : [],
    ),
  };
}

const useStyles = makeStyles()((theme) => ({
  // Transparent in the corner, shown on keyboard focus. Clipped away, or a single pixel (whose
  // rounded center falls outside the window), a real mouse click wouldn't reach it.
  open: {
    position: "fixed",
    left: 0,
    bottom: 0,
    width: 4,
    height: 4,
    padding: 0,
    border: 0,
    overflow: "hidden",
    opacity: 0,
    zIndex: theme.zIndex.drawer,
    "&:focus-visible": { width: "auto", height: "auto", padding: theme.spacing(0.5), opacity: 1 },
  },
  // Fixed: over the app, taking no layout space; below dialogs, so approvals stay on top
  panel: {
    position: "fixed",
    left: theme.spacing(1),
    bottom: theme.spacing(1),
    zIndex: theme.zIndex.drawer,
    width: 420,
    maxWidth: `calc(100vw - ${theme.spacing(2)})`,
    padding: theme.spacing(1),
    fontSize: theme.typography.caption.fontSize,
  },
  request: {
    font: "inherit",
    fontFamily: fontMonospace,
    color: "inherit",
    background: "transparent",
    resize: "vertical",
  },
  response: {
    margin: 0,
    maxHeight: "30vh",
    overflow: "auto",
    whiteSpace: "pre-wrap",
    wordBreak: "break-all",
    fontFamily: fontMonospace,
  },
  image: { maxWidth: "100%" },
}));

type Status = "idle" | "running" | "awaiting_approval" | "done" | "error";

/** How often a running request checks whether it waits on the user's approval */
const APPROVAL_POLL_MS = 200;

export default function DomAgentBridge({ api }: { api: BrowserAgentApi }): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes } = useStyles();
  const [open, setOpen] = useState(false);
  const [response, setResponse] = useState<
    { id?: string; status: Status } & Omit<DomResponse, "status">
  >({
    status: "idle",
    text: "",
    images: [],
  });
  const request = useRef<HTMLTextAreaElement>(null);
  const busy = response.status === "running" || response.status === "awaiting_approval";

  // ponytail: polls status() while a request runs; a callback from the dialog if 200 ms lags
  useEffect(() => {
    if (!busy) {
      return;
    }
    const timer = setInterval(() => {
      const status = api.status().waitingForApproval != undefined ? "awaiting_approval" : "running";
      setResponse((current) =>
        current.status === "running" || current.status === "awaiting_approval"
          ? { ...current, status }
          : current,
      );
    }, APPROVAL_POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [api, busy]);

  const execute = async () => {
    // One at a time: the button is disabled meanwhile, so a second request can't mix answers.
    if (busy || !request.current) {
      return;
    }
    const parsed = parseDomRequest(request.current.value);
    setResponse({ id: parsed.id, status: "running", text: "", images: [] });
    const { text, status, images } = await runDomRequest(api, parsed);
    setResponse({ id: parsed.id, status, text, images });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void execute();
    }
  };

  return (
    // On the body: inside the workspace, its stacking context would cover the button and panel
    <Portal>
      <button
        className={classes.open}
        id="digitalis-agent-open"
        type="button"
        aria-label={t("agentBridgeOpen")}
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
        }}
      >
        {t("agentBridgeOpen")}
      </button>
      {open && (
        <Paper
          elevation={8}
          role="region"
          aria-label={t("agentBridgeTitle")}
          className={classes.panel}
        >
          <Stack gap={1}>
            <textarea
              id="digitalis-agent-request"
              ref={request}
              aria-label={t("agentBridgeRequest")}
              placeholder='{"method":"list"}'
              rows={3}
              onKeyDown={onKeyDown}
              className={classes.request}
            />
            <Stack direction="row" gap={1}>
              <Button
                id="digitalis-agent-execute"
                variant="contained"
                size="small"
                disabled={busy}
                aria-label={t("agentBridgeExecute")}
                onClick={() => void execute()}
              >
                {t("agentBridgeExecute")}
              </Button>
              <Button
                id="digitalis-agent-close"
                size="small"
                aria-label={t("agentBridgeClose")}
                onClick={() => {
                  setOpen(false);
                }}
              >
                {t("agentBridgeClose")}
              </Button>
            </Stack>
            <pre
              id="digitalis-agent-response"
              aria-label={t("agentBridgeResponse")}
              aria-live="polite"
              data-request-id={response.id}
              data-status={response.status}
              className={classes.response}
            >
              {response.text}
            </pre>
            {response.images.map(({ id, src }) => (
              <img
                key={id}
                id={id}
                src={src}
                alt={t("agentBridgeImage")}
                className={classes.image}
              />
            ))}
          </Stack>
        </Paper>
      )}
    </Portal>
  );
}
