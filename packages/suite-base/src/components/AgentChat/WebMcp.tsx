// SPDX-License-Identifier: MPL-2.0

import { ReactElement, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import Logger from "@digitalis/log";
import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";
import { Checkbox, FormControlLabel } from "@digitalis/suite-base/ui";
import delay from "@digitalis/suite-base/util/delay";

import DomAgentBridge from "./DomAgentBridge";
import { toolInput } from "./openrouter";
import { AgentTool, ToolOutput } from "./tools";
import { useAgentTools } from "./useAgentTools";

const log = Logger.getLogger(__filename);

/** WebMCP (https://webmachinelearning.github.io/webmcp/); not in TypeScript's DOM types yet. */
export type ModelContext = {
  registerTool: (
    tool: {
      name: string;
      description: string;
      inputSchema: object;
      annotations: {
        readOnlyHint?: boolean;
        untrustedContentHint?: boolean;
        consequentialHint?: boolean;
      };
      execute: (
        input: Record<string, unknown>,
        options: { signal: AbortSignal },
      ) => Promise<unknown>;
    },
    options: { signal: AbortSignal },
  ) => Promise<void>;
};

export function getModelContext(): ModelContext | undefined {
  return (document as Document & { modelContext?: ModelContext }).modelContext;
}

type RegisteredTool = Parameters<ModelContext["registerTool"]>[0];

/**
 * Offers the tools on `target.digitalisTools`, for browser agents that run
 * page scripts (Claude in Chrome's javascript tool): `help()`, `status()`, `list()`, `list(name)`,
 * `call(name, input)` and `callText(name, input, maxChars?)`.
 * `list()` is a short index: the full descriptions together are long, and a browser agent's
 * output filter can block them whole (their examples look like query strings).
 */
/** callText's default length, about what a browser agent's page-script tool shows at once */
export const CALL_TEXT_MAX_CHARS = 8000;

/** What `digitalisTools.status()` reports */
export type BrowserAgentStatus = {
  /** The open dialog's summary, while a call waits on it */
  waitingForApproval: string | null;
  /** ISO time until which changes run without asking, while "don't ask again" lasts */
  changesAllowedWithoutAskingUntil: string | null;
};

/**
 * How long a call waits for a tool that isn't registered: the tools are offered again when the
 * source or the layout changes, and a call made right then must still find them.
 */
export const REREGISTER_WAIT_MS = 3000;

type BrowserAgentHooks = { status: () => BrowserAgentStatus; help: () => string };

/** What `windowModelContext` puts on `target.digitalisTools` */
export type BrowserAgentApi = {
  help: () => string;
  status: () => BrowserAgentStatus;
  list: (name?: string) => unknown;
  call: (name: string, input?: Record<string, unknown>) => Promise<unknown>;
  callText: (name: string, input?: Record<string, unknown>, maxChars?: number) => Promise<string>;
};

/** `text` cut to `maxChars`, with a note saying how to ask for less */
export function cutText(text: string, maxChars: unknown = CALL_TEXT_MAX_CHARS): string {
  // Anything but a positive count (a string, NaN, 0) means the default
  const max =
    typeof maxChars === "number" && Number.isFinite(maxChars) && maxChars > 0
      ? maxChars
      : CALL_TEXT_MAX_CHARS;
  return text.length > max
    ? `${text.slice(0, max)}\n…(cut at ${max} of ${text.length} chars: ask for less, e.g. a narrower time range, a lower limit or a field path, or pass a larger maxChars)`
    : text;
}

/** One API object and tool map per target, so a reference an agent holds keeps working. */
const installed = new WeakMap<
  Record<string, unknown>,
  { tools: Map<string, RegisteredTool>; hooks: BrowserAgentHooks; api: BrowserAgentApi }
>();

/** The API `windowModelContext` installed on `target`, for the DOM bridge */
export function browserAgentApi(target: Record<string, unknown>): BrowserAgentApi | undefined {
  return installed.get(target)?.api;
}

export function windowModelContext(
  target: Record<string, unknown>,
  hooks: BrowserAgentHooks,
): ModelContext {
  const existing = installed.get(target);
  if (existing) {
    existing.hooks = hooks;
    // Put back, should anything have replaced it
    target.digitalisTools = existing.api;
    return contextFor(existing.tools);
  }
  const tools = new Map<string, RegisteredTool>();
  const get = (name: string) => {
    const tool = tools.get(name);
    if (!tool) {
      throw new Error(`No tool named ${name}; list() names them.`);
    }
    return tool;
  };
  const call = async (name: string, input: Record<string, unknown> = {}) => {
    // Only while none are offered (between withdrawing and offering them again): a misspelled
    // name fails at once.
    for (const end = Date.now() + REREGISTER_WAIT_MS; tools.size === 0 && Date.now() < end; ) {
      await delay(50);
    }
    return await get(name).execute(input, { signal: new AbortController().signal });
  };
  const api: BrowserAgentApi = {
    help: () => state.hooks.help(),
    status: () => state.hooks.status(),
    list: (name?: string) => {
      if (name != undefined) {
        const { description, inputSchema, annotations } = get(name);
        return { name, description, inputSchema, annotations };
      }
      return [...tools.values()].map(
        ({ name: toolName, description, inputSchema, annotations }) => {
          const schema = inputSchema as { properties?: object; required?: string[] };
          return {
            name: toolName,
            summary: description.split(/(?<=\.)\s+(?=[A-Z])/, 1)[0],
            params: Object.keys(schema.properties ?? {}),
            required: schema.required ?? [],
            asksUser: annotations.consequentialHint === true,
          };
        },
      );
    },
    call,
    // The text parts of the result as one string, for agents that would unwrap it anyway. Cut
    // to `maxChars`: a browser agent's page-script tool shows only so much of a result.
    callText: async (
      name: string,
      input: Record<string, unknown> = {},
      maxChars = CALL_TEXT_MAX_CHARS,
    ) => {
      const text = (
        (await call(name, input)) as { content: { type: string; text?: string }[] }
      ).content
        .flatMap((part) => (part.type === "text" && part.text != undefined ? [part.text] : []))
        .join("\n");
      return cutText(text, maxChars);
    },
  };
  // The hooks are swapped when the component offers the tools again
  const state = { tools, hooks, api };
  installed.set(target, state);
  target.digitalisTools = api;
  return contextFor(tools);
}

function contextFor(tools: Map<string, RegisteredTool>): ModelContext {
  return {
    registerTool: async (tool, { signal }) => {
      tools.set(tool.name, tool);
      signal.addEventListener("abort", () => {
        if (tools.get(tool.name) === tool) {
          tools.delete(tool.name);
        }
      });
    },
  };
}

/** MCP-style content, which WebMCP clients read; screenshots go as an image part. */
export function toContent(output: ToolOutput): { content: object[] } {
  if (typeof output === "string") {
    return { content: [{ type: "text", text: output }] };
  }
  if ("video" in output) {
    return {
      content: [{ type: "text", text: `${output.text} It shows in the in-app chat only.` }],
    };
  }
  const [header = "", data = ""] = output.image.split(",", 2);
  return {
    content: [
      { type: "text", text: output.text },
      { type: "image", data, mimeType: /^data:([^;]+)/.exec(header)?.[1] ?? "image/jpeg" },
    ],
  };
}

type AskRequest = NonNullable<ReturnType<NonNullable<AgentTool["confirm"]>>>;

/** How long "don't ask again" lets a browser agent's changes (layout, settings, replacing the source) through without asking. */
const TRUST_MS = 10 * 60_000;

/**
 * Registers the tools with a WebMCP model context until `signal` aborts. A tool that changes
 * something waits for `ask` (the user's answer) on every call; `ask` may answer from a recent
 * "don't ask again" except for `ask: true` requests (code, screen capture).
 */
export function offerTools(
  modelContext: ModelContext,
  tools: readonly AgentTool[],
  ask: (request: AskRequest) => Promise<boolean>,
  signal: AbortSignal,
): void {
  // One dialog at a time: the app has one, and a second call would replace the first's.
  let asking = Promise.resolve(true);
  const askInTurn = async (request: AskRequest) => {
    const answer = asking.then(
      async () => await ask(request),
      async () => await ask(request),
    );
    asking = answer;
    return await answer;
  };
  const run = async (tool: AgentTool, input: Record<string, unknown>, callSignal: AbortSignal) => {
    try {
      // Inside the try: a bad input throws here, and the agent should read why. toolInput names
      // the parameters a call missed and the ones it sent instead.
      const checked = toolInput(tool, input);
      const request = tool.confirm?.(checked);
      if (request && (!(await askInTurn(request)) || callSignal.aborted)) {
        return toContent(
          "The user declined this change. Don't try it again; ask what they want instead.",
        );
      }
      return toContent(await tool.run(checked, callSignal));
    } catch (err) {
      return {
        ...toContent(`Error: ${err instanceof Error ? err.message : String(err)}`),
        isError: true,
      };
    }
  };
  for (const tool of tools) {
    const readOnly = tool.confirm == undefined && tool.changes !== true;
    modelContext
      .registerTool(
        {
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: {
            readOnlyHint: readOnly,
            // Topic names and message values come from the recording, not from the user.
            untrustedContentHint: readOnly,
            consequentialHint: tool.confirm != undefined,
          },
          execute: async (input, options) => await run(tool, input, options.signal),
        },
        { signal },
      )
      .catch((err: unknown) => {
        log.warn(`Could not offer ${tool.name} to browser agents`, err);
      });
  }
}

/**
 * Offers the agent's tools to AI agents built into the browser (WebMCP), so they can read the
 * recording and change the layout like the in-app chat: on `window.digitalisTools`, and through
 * `document.modelContext` where the browser has it. A browser agent's change asks in a dialog
 * (the standard leaves confirmation to the caller, so the app can't count on it); the user can let
 * changes (layout, settings, replacing the source) through for a few minutes, but code and screen
 * capture ask every time.
 */
// Hidden on screen but in the page text and accessibility tree, where browser agents look first.
const visuallyHidden = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
} as const;

export default function WebMcp(): ReactElement {
  const { t } = useTranslation("agentChat");
  const [confirm, confirmModal] = useConfirm();
  // The calling agent decides whether it takes images, so screenshots are always offered.
  const tools = useAgentTools({ vision: true });
  // Outside the effect: the tools change with the layout, and that must not end the trust.
  const trustedUntil = useRef(0);
  // What the open dialog asks, for status(): a call waiting on it gives no other sign.
  const waitingFor = useRef<string | undefined>(undefined);
  const [api, setApi] = useState<BrowserAgentApi>();

  useEffect(() => {
    // Both: a browser can have WebMCP while its agent (Claude in Chrome) doesn't read it.
    const contexts = [
      getModelContext(),
      windowModelContext(window as unknown as Record<string, unknown>, {
        help: () => t("browserAgentHelp", { maxChars: CALL_TEXT_MAX_CHARS }),
        status: () => ({
          waitingForApproval: waitingFor.current ?? null,
          changesAllowedWithoutAskingUntil:
            Date.now() < trustedUntil.current ? new Date(trustedUntil.current).toISOString() : null,
        }),
      }),
    ].filter((context) => context != undefined);
    const modelContext: ModelContext = {
      registerTool: async (tool, options) => {
        await Promise.all(
          contexts.map(async (context) => {
            await context.registerTool(tool, options);
          }),
        );
      },
    };
    const registered = new AbortController();
    const ask = async ({ summary, detail, ask: always }: AskRequest) => {
      if (always !== true && Date.now() < trustedUntil.current) {
        return true;
      }
      const choice = { trust: false };
      waitingFor.current = summary;
      let allowed: boolean;
      try {
        allowed =
          (await confirm({
            title: t("browserAgentAsks"),
            prompt: (
              <>
                <p>{summary}</p>
                {detail != undefined && <pre style={{ whiteSpace: "pre-wrap" }}>{detail}</pre>}
                {always !== true && (
                  <FormControlLabel
                    control={<Checkbox onChange={(_event, checked) => (choice.trust = checked)} />}
                    label={t("browserAgentTrust")}
                  />
                )}
              </>
            ),
            ok: t("allow"),
          })) === "ok";
      } finally {
        // Also when the dialog goes without an answer, e.g. on unmount.
        waitingFor.current = undefined;
      }
      if (allowed && choice.trust) {
        trustedUntil.current = Date.now() + TRUST_MS;
      }
      return allowed;
    };
    offerTools(modelContext, tools, ask, registered.signal);
    setApi(browserAgentApi(window as unknown as Record<string, unknown>));
    return () => {
      registered.abort();
    };
  }, [confirm, t, tools]);

  return (
    <>
      <div style={visuallyHidden}>{t("browserAgentHint")}</div>
      {api && <DomAgentBridge api={api} />}
      {confirmModal}
    </>
  );
}
