// SPDX-License-Identifier: MPL-2.0

import { ReactElement, useEffect } from "react";
import { useTranslation } from "react-i18next";

import Logger from "@lichtblick/log";
import { useConfirm } from "@lichtblick/suite-base/hooks/useConfirm";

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
    const readOnly = tool.confirm == undefined && tool.playback !== true;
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
 * recording and change the layout like the in-app chat. Rendered only where the browser has
 * `document.modelContext`. A browser agent's change asks in a dialog every time: the standard
 * leaves confirmation to the caller, so the app can't count on it.
 */
export default function WebMcp(): ReactElement | undefined {
  const { t } = useTranslation("agentChat");
  const [confirm, confirmModal] = useConfirm();
  // The calling agent decides whether it takes images, so screenshots are always offered.
  const tools = useAgentTools({ vision: true });

  useEffect(() => {
    const modelContext = getModelContext();
    if (!modelContext) {
      return;
    }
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

  return confirmModal;
}
