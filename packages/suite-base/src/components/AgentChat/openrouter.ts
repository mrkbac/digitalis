// SPDX-License-Identifier: MPL-2.0

import { AgentTool } from "./tools";

const API = "https://openrouter.ai/api/v1";

/** Served from the app's origin (suite-web public/); hands the login code back to this window. */
const CALLBACK_PATH = "openrouter-callback.html";
const LOGIN_CHANNEL = "openrouter-login";
/** OpenRouter's login code expires after 10 minutes. */
const LOGIN_TIMEOUT_MS = 10 * 60_000;

/** Tool rounds per question. Free models allow 50 requests a day, so a looping model must stop. */
const MAX_ROUNDS = 12;

/** OpenAI-compatible chat messages, as OpenRouter takes them */
export type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type ChatModel = { id: string; name: string };

const SYSTEM_PROMPT = `You are the assistant inside a robotics data visualization app. The user has a recording or live robot connection open, and you answer questions about its data with your tools.

- Start with get_overview unless you already know the topics. Use get_schema to learn fields before writing a message path.
- Read only what you need: a field path such as "/odom.twist.twist.linear.x" instead of whole messages, and a narrow time range once you know where to look. get_messages reports min/max/mean over every message in the range, so a whole-recording question usually takes one call.
- Times are seconds since the recording's start. Whenever you mention a moment in the recording, write it as a markdown link "[12.3 s](#t=12.3)": the user can click it to jump there.
- Base every claim on data you read. Say so when the data can't answer the question.
- Be brief. Use short lists or a small table when they help.`;

/** Preferred free models, best tool use first; the rest of the free list follows. */
const PREFERRED = ["nvidia/nemotron-3-ultra-550b-a55b:free", "google/gemma-4-31b-it:free"];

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
    return "OpenRouter's free limit is reached (20 requests a minute; 50 a day, or 1000 after buying $10 of credits). Try again later or pick another model.";
  }
  if (response.status === 402) {
    return "Your OpenRouter balance is negative, which blocks free models too.";
  }
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body.error?.message ?? `OpenRouter answered ${response.status}`;
  } catch {
    return `OpenRouter answered ${response.status}`;
  }
}

/** Free models that can call tools, preferred ones first. Needs no key. */
export async function listFreeToolModels(): Promise<ChatModel[]> {
  const response = await fetch(`${API}/models?supported_parameters=tools`);
  if (!response.ok) {
    await throwFor(response);
  }
  const { data } = (await response.json()) as {
    data: { id: string; name: string; supported_parameters?: string[] }[];
  };
  const rank = (id: string) => {
    const i = PREFERRED.indexOf(id);
    return i === -1 ? PREFERRED.length : i;
  };
  return data
    .filter((m) => m.id.endsWith(":free") && m.supported_parameters?.includes("tools") === true)
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) =>
      rank(a.id) - rank(b.id) !== 0 ? rank(a.id) - rank(b.id) : a.name.localeCompare(b.name),
    );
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
    throw new Error("The browser blocked the login window. Allow popups for this site.");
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

type RunArgs = {
  apiKey: string;
  model: string;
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

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const response = await fetch(`${API}/chat/completions`, {
      method: "POST",
      signal,
      headers: { Authorization: `Bearer ${args.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: args.model,
        messages: [{ role: "system", content: SYSTEM_PROMPT }, ...history],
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

    const results = await Promise.all(
      toolCalls.map(async (call): Promise<ChatMessage> => {
        const tool = tools.find((candidate) => candidate.name === call.function.name);
        try {
          if (!tool) {
            throw new Error(`Unknown tool ${call.function.name}`);
          }
          // Models send arguments as a JSON string, and free ones get it wrong now and then.
          const input = JSON.parse(call.function.arguments || "{}") as unknown;
          if (input == undefined || typeof input !== "object" || Array.isArray(input)) {
            throw new Error("Tool arguments must be a JSON object");
          }
          const content = await tool.run(input as Record<string, unknown>, signal);
          return { role: "tool", tool_call_id: call.id, content };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          return { role: "tool", tool_call_id: call.id, content: `Error: ${message}` };
        }
      }),
    );
    history = [...history, ...results];
    args.onHistory(history);
    if (signal.aborted) {
      return "Stopped.";
    }
  }
  return `Stopped after ${MAX_ROUNDS} tool rounds without an answer.`;
}
