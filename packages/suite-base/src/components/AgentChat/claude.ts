// SPDX-License-Identifier: MPL-2.0

import Anthropic from "@anthropic-ai/sdk";

import { AgentTool } from "./tools";

export type ChatModel = {
  id: string;
  label: string;
  /** US$ per million tokens, for the cost shown in the chat */
  inputPerM: number;
  outputPerM: number;
  cacheReadPerM: number;
  /** Re-run a declined request on another model inside the same call */
  fallbacks: boolean;
};

export const CHAT_MODELS: ChatModel[] = [
  {
    id: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    inputPerM: 4,
    outputPerM: 20,
    cacheReadPerM: 0.2,
    fallbacks: true,
  },
  {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    inputPerM: 2,
    outputPerM: 10,
    cacheReadPerM: 0.1,
    fallbacks: true,
  },
  {
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5 (low cost)",
    inputPerM: 0.1,
    outputPerM: 0.5,
    cacheReadPerM: 0.01,
    fallbacks: false,
  },
];

const SYSTEM_PROMPT = `You are the assistant inside Lichtblick, a robotics data visualization app. The user has a recording or live robot connection open, and you answer questions about its data with your tools.

- Start with get_overview unless you already know the topics. Use get_schema to learn fields before writing a message path.
- Read only what you need: a field path such as "/odom.twist.twist.linear.x" instead of whole messages, and a narrow time range once you know where to look. get_messages reports min/max/mean over every message in the range, so a whole-recording question usually takes one call.
- Times are seconds since the recording's start. Whenever you mention a moment in the recording, write it as a markdown link "[12.3 s](#t=12.3)": the user can click it to jump there.
- Base every claim on data you read. Say so when the data can't answer the question.
- Be brief. Use short lists or a small table when they help.`;

export type Usage = { inputTokens: number; outputTokens: number; costUsd: number };

function usageOf(model: ChatModel, usage: Anthropic.Beta.BetaUsage): Usage {
  const input = usage.input_tokens;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const output = usage.output_tokens;
  const costUsd =
    ((input + cacheWrite * 1.25) * model.inputPerM +
      cacheRead * model.cacheReadPerM +
      output * model.outputPerM) /
    1e6;
  return { inputTokens: input + cacheWrite + cacheRead, outputTokens: output, costUsd };
}

type RunArgs = {
  apiKey: string;
  model: ChatModel;
  tools: AgentTool[];
  /** The conversation so far, ending with the user's new message */
  history: Anthropic.Beta.BetaMessageParam[];
  signal: AbortSignal;
  onText: (textSoFar: string) => void;
  onHistory: (history: Anthropic.Beta.BetaMessageParam[]) => void;
  onUsage: (usage: Usage) => void;
};

/** Run Claude and its tool calls until it answers. Returns why it stopped when that isn't an answer. */
export async function runClaude(args: RunArgs): Promise<string | undefined> {
  const { model, tools, signal } = args;
  // The key never leaves the browser except to the API, which is the point of a key of your own.
  const client = new Anthropic({ apiKey: args.apiKey, dangerouslyAllowBrowser: true });
  const toolParams: Anthropic.Beta.BetaTool[] = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.inputSchema,
    eager_input_streaming: true,
  }));
  let history = args.history;
  let unparseable = 0;

  for (;;) {
    const stream = client.beta.messages.stream(
      {
        model: model.id,
        max_tokens: 64_000,
        system: SYSTEM_PROMPT,
        tools: toolParams,
        messages: history,
        output_config: { effort: "medium" },
        cache_control: { type: "ephemeral" },
        ...(model.fallbacks && {
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        }),
      },
      { signal },
    );
    stream.on("text", (_delta, snapshot) => {
      args.onText(snapshot);
    });

    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await stream.finalMessage();
      unparseable = 0;
    } catch (err) {
      // A tool input that can't be parsed, or a dropped connection: ask again, a couple of times.
      if (err instanceof Anthropic.APIError || signal.aborted || unparseable++ >= 2) {
        throw err;
      }
      continue;
    }
    args.onUsage(usageOf(model, message.usage));
    history = [...history, { role: "assistant", content: message.content }];
    args.onHistory(history);

    if (message.stop_reason === "refusal") {
      return "The model declined to answer.";
    }
    const toolUses = message.content.filter(
      (block): block is Anthropic.Beta.BetaToolUseBlock => block.type === "tool_use",
    );
    if (message.stop_reason === "pause_turn") {
      continue;
    }
    if (toolUses.length === 0) {
      return message.stop_reason === "max_tokens" ? "The answer hit the length limit." : undefined;
    }
    if (message.stop_reason === "max_tokens") {
      // A cut-off tool input can still look valid: don't run it.
      return "A tool call hit the length limit.";
    }

    const results = await Promise.all(
      toolUses.map(async (use): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
        const tool = tools.find((candidate) => candidate.name === use.name);
        const input = use.input;
        try {
          if (!tool) {
            throw new Error(`Unknown tool ${use.name}`);
          }
          if (input == undefined || typeof input !== "object" || Array.isArray(input)) {
            throw new Error("Tool input must be an object");
          }
          const content = await tool.run(input as Record<string, unknown>, signal);
          return { type: "tool_result", tool_use_id: use.id, content };
        } catch (err) {
          return {
            type: "tool_result",
            tool_use_id: use.id,
            is_error: true,
            content: err instanceof Error ? err.message : String(err),
          };
        }
      }),
    );
    history = [...history, { role: "user", content: results }];
    args.onHistory(history);
    if (signal.aborted) {
      return "Stopped.";
    }
    args.onText("");
  }
}
