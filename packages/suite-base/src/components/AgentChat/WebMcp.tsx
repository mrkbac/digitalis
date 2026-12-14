// SPDX-License-Identifier: MPL-2.0

import { ReactElement, useEffect } from "react";
import { useTranslation } from "react-i18next";

import Logger from "@digitalis/log";
import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";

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
 * page scripts (Claude in Chrome's javascript tool): `list()` and `call(name, input)`.
 */
export function windowModelContext(target: Record<string, unknown>): ModelContext {
  const tools = new Map<string, RegisteredTool>();
  target.digitalisTools = {
    list: () =>
      [...tools.values()].map(({ name, description, inputSchema, annotations }) => ({
        name,
        description,
        inputSchema,
        annotations,
      })),
    call: async (name: string, input: Record<string, unknown> = {}) => {
      const tool = tools.get(name);
      if (!tool) {
        throw new Error(`No tool named ${name}; list() names them.`);
      }
      return await tool.execute(input, { signal: new AbortController().signal });
    },
  };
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

/**
 * Registers the tools with a WebMCP model context until `signal` aborts. A tool that changes
 * something waits for `ask` (the user's answer) every time.
 */
export function offerTools(
  modelContext: ModelContext,
  tools: readonly AgentTool[],
  ask: (request: { summary: string; detail?: string }) => Promise<boolean>,
  signal: AbortSignal,
): void {
  // One dialog at a time: the app has one, and a second call would replace the first's.
  let asking = Promise.resolve(true);
  const askInTurn = async (request: { summary: string; detail?: string }) => {
    const answer = asking.then(
      async () => await ask(request),
      async () => await ask(request),
    );
    asking = answer;
    return await answer;
  };
  const run = async (tool: AgentTool, input: Record<string, unknown>, callSignal: AbortSignal) => {
    try {
      // Inside the try: a bad input throws here, and the agent should read why.
      const request = tool.confirm?.(input);
      if (request && (!(await askInTurn(request)) || callSignal.aborted)) {
        return toContent(
          "The user declined this change. Don't try it again; ask what they want instead.",
        );
      }
      return toContent(await tool.run(input, callSignal));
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
 * `document.modelContext` where the browser has it. A browser agent's change asks in a dialog every
 * time: the standard leaves confirmation to the caller, so the app can't count on it.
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

  useEffect(() => {
    // Both: a browser can have WebMCP while its agent (Claude in Chrome) doesn't read it.
    const contexts = [
      getModelContext(),
      windowModelContext(window as unknown as Record<string, unknown>),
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
    const ask = async ({ summary, detail }: { summary: string; detail?: string }) =>
      (await confirm({
        title: t("browserAgentAsks"),
        prompt: (
          <>
            <p>{summary}</p>
            {detail != undefined && <pre style={{ whiteSpace: "pre-wrap" }}>{detail}</pre>}
          </>
        ),
        ok: t("allow"),
      })) === "ok";
    offerTools(modelContext, tools, ask, registered.signal);
    return () => {
      registered.abort();
    };
  }, [confirm, t, tools]);

  return (
    <>
      <div style={visuallyHidden}>{t("browserAgentHint")}</div>
      {confirmModal}
    </>
  );
}
