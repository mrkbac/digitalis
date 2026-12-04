// SPDX-License-Identifier: MPL-2.0

import { AgentTool } from "./tools";

const API = "https://openrouter.ai/api/v1";

/** Served from the app's origin (suite-web public/); hands the login code back to this window. */
const CALLBACK_PATH = "openrouter-callback.html";
const LOGIN_CHANNEL = "openrouter-login";
/** OpenRouter's login code expires after 10 minutes. */
const LOGIN_TIMEOUT_MS = 10 * 60_000;

/**
 * Model calls per question, so a looping model stops. Building a layout takes many; free models
 * allow 20 requests a minute and 50 a day, so they get fewer.
 */
const MAX_ROUNDS = 40;
const MAX_FREE_ROUNDS = 20;

/** OpenAI-compatible chat messages, as OpenRouter takes them */
export type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };
export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | ContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

const SYSTEM_PROMPT = `You are the assistant inside a robotics data visualization app. The user has a recording or live robot connection open, and you answer questions about its data with your tools.

- Start with get_overview unless you already know the topics. Use get_schema to learn fields before writing a message path.
- Read only what you need: a field path such as "/odom.twist.twist.linear.x" instead of whole messages, and a narrow time range once you know where to look. get_messages reports min/max/mean over every message in the range, so a whole-recording question usually takes one call.
- For "is anything wrong with this recording" or data quality in general, start with check_recording.
- When a question needs computing over many messages (counts, durations, thresholds, combining topics), write a run_analysis instead of reading samples.
- For gaps, dropouts, stalls or rates use get_topic_timing: it measures the time between messages. Never claim intervals or periodicity you did not measure.
- Times are seconds since the recording's start. Whenever you mention a moment in the recording, including in lists and tables, write it as a markdown link "[12.3 s](#t=12.3)": the user can click it to jump there.
- Each round of tool calls counts against a limit. Call tools that don't depend on each other together in one round: several get_schema, open_in_panel or add_panel calls at once.
- You can also change the layout and write user scripts when the user asks for it, never on your own. Read get_layout first. To show data use open_in_panel, which sets the panel up; write a user script only for values no message path gives, then show its output topic. Layout changes apply at once and the user can undo them all; scripts and screenshots ask the user first. Don't ask for permission in text.
- For a whole layout (a dashboard, several tabs): read get_layout and the schemas you need in one or two rounds, open every panel in one round, then place them all with a single arrange_layout or Tab panel update. Read get_layout again only to check the result.
- Base every claim on data you read. Say so when the data can't answer the question.
- Be brief: lead with the answer in a sentence or two, then at most a short list or small table. No closing offers of further help, and never name your tools.`;

/** The key was rejected: expired, revoked or deleted. The user has to log in again. */
export class AuthError extends Error {}

/** Throw a readable error for a failed response; an AuthError when the key no longer works. */
async function throwFor(response: Response): Promise<never> {
  if (response.status === 401) {
    throw new AuthError("Your OpenRouter login expired or was revoked. Log in again.");
  }
  throw new Error(await errorText(response));
}

async function errorText(response: Response): Promise<string> {
  if (response.status === 429) {
    // Free models share each provider's quota; when that runs out OpenRouter says "upstream".
    if ((await response.text()).includes("upstream")) {
      return "This free model is busy at its provider right now. Try again in a minute or pick another model.";
    }
    return "OpenRouter's free limit is reached (20 requests a minute; 50 a day, or 1000 after buying $10 of credits). Try again later or pick another model.";
  }
  if (response.status === 402) {
    return "Out of OpenRouter credits. Add credits on openrouter.ai, or pick a free model (a negative balance blocks those too).";
  }
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    if (body.error?.message?.includes("ZDR") === true) {
      return 'Your OpenRouter account allows only providers that keep no data, and this model has none. Turn on the "No data retention" filter in the model list, or change it in your OpenRouter privacy settings.';
    }
    return body.error?.message ?? `OpenRouter answered ${response.status}`;
  } catch {
    return `OpenRouter answered ${response.status}`;
  }
}

/**
 * US$ this key can still spend on paid models: the account's credits left, capped by the key's own
 * spending limit if it has one. Undefined when OpenRouter doesn't say.
 */
export async function getSpendable(apiKey: string): Promise<number | undefined> {
  const get = async (path: string) => {
    const response = await fetch(`${API}${path}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!response.ok) {
      await throwFor(response);
    }
    return ((await response.json()) as { data?: Record<string, unknown> }).data ?? {};
  };
  const [credits, key] = await Promise.all([get("/credits"), get("/key")]);
  const { total_credits: total, total_usage: used } = credits;
  if (typeof total !== "number" || typeof used !== "number") {
    return undefined;
  }
  const remaining = key.limit_remaining;
  return Math.min(total - used, typeof remaining === "number" ? remaining : Infinity);
}

function base64Url(bytes: ArrayBuffer | Uint8Array): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Log in to OpenRouter in a popup (OAuth PKCE) and return a key for this user. The page and its
 * open recording stay as they are; nothing but the key comes back.
 */
export async function login(): Promise<string> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const state = base64Url(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = base64Url(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  const callback = new URL(CALLBACK_PATH, document.baseURI);
  callback.searchParams.set("state", state);
  const authUrl = new URL("https://openrouter.ai/auth");
  authUrl.searchParams.set("callback_url", callback.href);
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  // The app is cross-origin isolated (COOP same-origin), so the popup loses its opener as soon as
  // it reaches openrouter.ai: `popup.closed` turns true at once and postMessage to the opener can't
  // work. The callback page answers on a BroadcastChannel instead, which any same-origin page reaches.
  if (!window.open(authUrl, "openrouter-login", "popup,width=520,height=720")) {
    throw new Error(
      "Couldn't open the login window. Allow popups for this site, or paste an OpenRouter key below.",
    );
  }
  const channel = new BroadcastChannel(LOGIN_CHANNEL);
  const code = new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => {
      channel.close();
      reject(new Error("Login timed out"));
    }, LOGIN_TIMEOUT_MS);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      const data = event.data as { code?: unknown; state?: unknown } | undefined;
      if (data?.state !== state || typeof data.code !== "string") {
        return;
      }
      clearTimeout(timeout);
      channel.close();
      resolve(data.code);
    };
  });

  const response = await fetch(`${API}/auth/keys`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: await code,
      code_verifier: verifier,
      code_challenge_method: "S256",
    }),
  });
  if (!response.ok) {
    await throwFor(response);
  }
  const { key } = (await response.json()) as { key: string };
  return key;
}

/**
 * A stopped run can leave tool calls without results, and providers reject a conversation like
 * that. Leave those calls, and any results they did get, out of what the model sees.
 */
export function answeredOnly(history: ChatMessage[]): ChatMessage[] {
  const answered = new Set(history.flatMap((m) => (m.role === "tool" ? [m.tool_call_id] : [])));
  const dropped = new Set(
    history.flatMap((m) =>
      m.role === "assistant" && m.tool_calls?.some((call) => !answered.has(call.id)) === true
        ? m.tool_calls.map((call) => call.id)
        : [],
    ),
  );
  return history.filter((m) =>
    m.role === "assistant"
      ? m.tool_calls?.some((call) => dropped.has(call.id)) !== true
      : m.role !== "tool" || !dropped.has(m.tool_call_id),
  );
}

/**
 * Screenshots are large and only the newest one shows the panel as it is now: send that one, and
 * none to a model that can't take images (the user can switch models mid-chat).
 */
export function latestImageOnly(
  history: ChatMessage[],
  { vision }: { vision: boolean },
): ChatMessage[] {
  // Index of the newest image part, in the message that holds it; one round can add several.
  let keep: [number, number] | undefined;
  if (vision) {
    history.forEach((m, i) => {
      if (m.role === "user" && Array.isArray(m.content)) {
        const part = m.content.findLastIndex((p) => p.type === "image_url");
        if (part !== -1) {
          keep = [i, part];
        }
      }
    });
  }
  return history.map((m, i) =>
    m.role === "user" && Array.isArray(m.content)
      ? {
          ...m,
          content: m.content.filter(
            (p, j) => p.type !== "image_url" || (keep?.[0] === i && keep[1] === j),
          ),
        }
      : m,
  );
}

type RunArgs = {
  apiKey: string;
  model: string;
  /** Whether the model takes images */
  vision: boolean;
  /** The chat, so OpenRouter keeps it on one provider and that provider's prompt cache */
  sessionId?: string;
  /** Only providers that keep no prompts */
  zdrOnly: boolean;
  tools: AgentTool[];
  /** The conversation so far, ending with the user's new message */
  history: ChatMessage[];
  signal: AbortSignal;
  onHistory: (history: ChatMessage[]) => void;
};

/** Run the model and its tool calls until it answers. Returns why it stopped when that isn't an answer. */
export async function runOpenRouter(args: RunArgs): Promise<string | undefined> {
  const { tools, signal } = args;
  const toolParams = tools.map((tool) => ({
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
  }));
  let history = args.history;

  const maxRounds = args.model.endsWith(":free") ? MAX_FREE_ROUNDS : MAX_ROUNDS;
  for (let round = 0; round < maxRounds; round++) {
    const response = await fetch(`${API}/chat/completions`, {
      method: "POST",
      signal,
      headers: { Authorization: `Bearer ${args.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: args.model,
        session_id: args.sessionId,
        // Claude caches only when asked; the other providers cache a repeated prefix on their own.
        ...(args.model.startsWith("anthropic/") && { cache_control: { type: "ephemeral" } }),
        ...(args.zdrOnly && { provider: { zdr: true } }),
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          ...latestImageOnly(answeredOnly(history), { vision: args.vision }),
        ],
        tools: toolParams,
      }),
    });
    if (!response.ok) {
      await throwFor(response);
    }
    const body = (await response.json()) as {
      choices?: { message: ChatMessage & { role: "assistant" }; finish_reason?: string }[];
      error?: { message?: string };
    };
    if (signal.aborted) {
      return "Stopped.";
    }
    const choice = body.choices?.[0];
    if (!choice) {
      // Providers behind OpenRouter can fail inside a 200.
      throw new Error(body.error?.message ?? "The model returned no answer");
    }
    const { content: answer, tool_calls: calls } = choice.message;
    const toolCalls = calls ?? [];
    history = [
      ...history,
      {
        role: "assistant",
        content: answer,
        ...(toolCalls.length > 0 && { tool_calls: toolCalls }),
      },
    ];
    args.onHistory(history);
    if (toolCalls.length === 0) {
      return choice.finish_reason === "length" ? "The answer hit the length limit." : undefined;
    }

    // Tool messages can't hold images: they follow the round's results as a user message.
    const images: ContentPart[] = [];
    // One at a time, in order: changes build on each other and each may wait for the user's approval.
    for (const call of toolCalls) {
      const tool = tools.find((candidate) => candidate.name === call.function.name);
      let content: string;
      try {
        if (!tool) {
          throw new Error(`Unknown tool ${call.function.name}`);
        }
        // Models send arguments as a JSON string, and free ones get it wrong now and then.
        const input = JSON.parse(call.function.arguments || "{}") as unknown;
        if (input == undefined || typeof input !== "object" || Array.isArray(input)) {
          throw new Error("Tool arguments must be a JSON object");
        }
        const output = await tool.run(input as Record<string, unknown>, signal);
        if (typeof output === "string") {
          content = output;
        } else {
          content = output.text;
          images.push(
            { type: "text", text: output.text },
            { type: "image_url", image_url: { url: output.image } },
          );
        }
      } catch (err) {
        content = `Error: ${err instanceof Error ? err.message : String(err)}`;
      }
      // Stop can come while a tool runs or waits for approval: run no further tools and write
      // nothing back. TypeScript keeps the narrowing from before the await.
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (signal.aborted) {
        return "Stopped.";
      }
      history = [...history, { role: "tool", tool_call_id: call.id, content }];
      args.onHistory(history);
    }
    if (images.length > 0) {
      history = [...history, { role: "user", content: images }];
      args.onHistory(history);
    }
  }
  return `Stopped after ${maxRounds} tool rounds without an answer. Say "continue" to let it go on.`;
}
