/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { needsHttpProxy, proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

import {
  DEFAULT_MAX_TOKENS,
  detectContextTokens,
  Endpoint,
  endpointErrorText,
  fetchEndpoint,
  isLocalEndpoint,
  listEndpointModels,
  parseEndpoints,
  unreachableMessage,
} from "./endpoints";
import { runOpenRouter } from "./openrouter";

// The real proxy decision (jsdom's page is http://localhost, so it never proxies), observable
vi.mock("@digitalis/suite-base/util/httpProxy", async (importOriginal) => {
  const real = await importOriginal<typeof import("@digitalis/suite-base/util/httpProxy")>();
  return {
    ...real,
    needsHttpProxy: vi.fn(real.needsHttpProxy),
    proxiedFetch: vi.fn(real.proxiedFetch),
  };
});

const ollama: Endpoint = {
  id: "1",
  name: "Ollama",
  baseUrl: "http://localhost:11434/v1/",
  model: "llama3.1",
  vision: false,
};

afterEach(() => {
  vi.restoreAllMocks();
});

async function request(endpoint: Endpoint | undefined) {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] =
    [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    calls.push({
      url: url as string,
      headers: init?.headers as Record<string, string>,
      body: JSON.parse(init?.body as string) as Record<string, unknown>,
    });
    return new Response(
      JSON.stringify({ choices: [{ message: { role: "assistant", content: "hi" } }] }),
    );
  });
  await runOpenRouter({
    ...(endpoint
      ? { endpoint, model: endpoint.model }
      : { apiKey: "or-key", model: "anthropic/claude-test", sessionId: "chat-1", zdrOnly: true }),
    vision: false,
    tools: [],
    history: [{ role: "user", content: "hi" }],
    signal: new AbortController().signal,
    onHistory: () => {},
  });
  return calls[0]!;
}

describe("requests per endpoint", () => {
  it("sends OpenRouter its own fields and key", async () => {
    const { url, headers, body } = await request(undefined);
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(headers.Authorization).toBe("Bearer or-key");
    expect(body).toMatchObject({
      session_id: "chat-1",
      cache_control: { type: "ephemeral" },
      provider: { zdr: true },
    });
  });

  it("sends a keyless local server no auth and none of OpenRouter's fields", async () => {
    const { url, headers, body } = await request(ollama);
    expect(url).toBe("http://localhost:11434/v1/chat/completions");
    expect(headers.Authorization).toBeUndefined();
    expect(body.model).toBe("llama3.1");
    expect(Object.keys(body).sort()).toEqual([
      "max_tokens",
      "messages",
      "model",
      "stream",
      "stream_options",
      "tools",
    ]);
    expect(body.max_tokens).toBe(DEFAULT_MAX_TOKENS);
  });

  it("sends the server's own answer limit, under OpenAI's newer name for OpenAI", async () => {
    expect((await request({ ...ollama, maxTokens: 4096 })).body.max_tokens).toBe(4096);
    const { body } = await request({ ...ollama, baseUrl: "https://api.openai.com/v1" });
    expect(body.max_completion_tokens).toBe(DEFAULT_MAX_TOKENS);
    expect(body.max_tokens).toBeUndefined();
  });

  it("sends OpenRouter no answer limit, so the model's own maximum applies", async () => {
    const { body } = await request(undefined);
    expect(body.max_tokens).toBeUndefined();
    expect(body.max_completion_tokens).toBeUndefined();
  });

  it("sends a server its own key, never the OpenRouter one", async () => {
    const { url, headers } = await request({
      ...ollama,
      name: "OpenAI",
      baseUrl: "https://api.openai.com/v1",
      apiKey: " sk-test ",
    });
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(headers.Authorization).toBe("Bearer sk-test");
  });

  it("explains an unreachable server instead of 'Failed to fetch'", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(
      runOpenRouter({
        endpoint: ollama,
        model: "llama3.1",
        vision: false,
        tools: [],
        history: [{ role: "user", content: "hi" }],
        signal: new AbortController().signal,
        onHistory: () => {},
      }),
    ).rejects.toThrow(`OLLAMA_ORIGINS=${window.location.origin}`);
  });
});

describe("fetchEndpoint", () => {
  const remote = { name: "GPU box", baseUrl: "http://gpu-box:11434/v1" };

  it("sends requests through proxiedFetch, which relays a remote http:// server", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    const signal = new AbortController().signal;
    const init = { method: "POST", body: "{}", signal };
    await fetchEndpoint(remote, "http://gpu-box:11434/v1/chat/completions", init);
    expect(proxiedFetch).toHaveBeenCalledWith("http://gpu-box:11434/v1/chat/completions", init);
  });

  it("names the extension's origin when the relayed request failed", async () => {
    vi.mocked(needsHttpProxy).mockReturnValueOnce(true);
    vi.mocked(proxiedFetch).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(fetchEndpoint(remote, "http://gpu-box:11434/v1/models")).rejects.toThrow(
      "OLLAMA_ORIGINS=chrome-extension://*",
    );
  });
});

describe("unreachableMessage", () => {
  it("names CORS and the fix for each common server", () => {
    expect(unreachableMessage(ollama)).toContain("CORS");
    expect(unreachableMessage(ollama)).toContain("OLLAMA_ORIGINS");
    expect(
      unreachableMessage({ name: "LM Studio", baseUrl: "http://localhost:1234/v1" }),
    ).toContain("Enable CORS");
  });

  it("says when the URL isn't one", () => {
    expect(unreachableMessage({ name: "x", baseUrl: "localhost" })).toContain("isn't a valid URL");
  });
});

describe("endpointErrorText", () => {
  const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });

  it("blames the key on 401 and 403", async () => {
    expect(await endpointErrorText(ollama, json({}, 401))).toBe(
      "Ollama rejected the API key (401). Check the key in the server settings.",
    );
    expect(await endpointErrorText(ollama, json({}, 403))).toContain("rejected the API key");
  });

  it("names an unknown model", async () => {
    const response = json(
      { error: { message: 'model "llama3.1" not found, try pulling it first' } },
      404,
    );
    expect(await endpointErrorText(ollama, response)).toBe(
      'Ollama doesn\'t have the model "llama3.1": model "llama3.1" not found, try pulling it first',
    );
  });

  it("points a bare 404 at the base URL", async () => {
    expect(await endpointErrorText(ollama, new Response("", { status: 404 }))).toContain(
      "usually ends in /v1",
    );
  });

  it("passes on the server's own message in any of the usual shapes", async () => {
    expect(await endpointErrorText(ollama, json({ error: { message: "bad tools" } }, 400))).toBe(
      "Ollama: bad tools",
    );
    expect(await endpointErrorText(ollama, json({ error: "bad tools" }, 400))).toBe(
      "Ollama: bad tools",
    );
    expect(await endpointErrorText(ollama, new Response("oops", { status: 500 }))).toBe(
      "Ollama answered 500",
    );
  });
});

describe("listEndpointModels", () => {
  it("lists the server's model ids, sorted", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: "qwen3" }, { id: "llama3.1" }, {}] })),
    );
    expect(await listEndpointModels(ollama)).toEqual(["llama3.1", "qwen3"]);
    expect(vi.mocked(fetch).mock.calls[0]![0]).toBe("http://localhost:11434/v1/models");
  });
});

describe("detectContextTokens", () => {
  /** A server that answers only `path`, with `body` */
  function server(path: string, body: unknown) {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      url === path
        ? new Response(JSON.stringify(body))
        : new Response("not found", { status: 404 }),
    );
  }

  it("reads the context a loaded Ollama model runs with", async () => {
    server("http://localhost:11434/api/ps", {
      models: [{ name: "llama3.1", context_length: 8192 }],
    });
    expect(await detectContextTokens(ollama)).toBe(8192);
  });

  it("reads LM Studio's, llama.cpp's and vLLM's", async () => {
    const at = (baseUrl: string) => ({ ...ollama, baseUrl });
    server("http://localhost:1234/api/v0/models/llama3.1", {
      max_context_length: 131072,
      loaded_context_length: 4096,
    });
    expect(await detectContextTokens(at("http://localhost:1234/v1"))).toBe(4096);
    server("http://localhost:8080/props", {
      default_generation_settings: { n_ctx: 16384 },
    });
    expect(await detectContextTokens(at("http://localhost:8080/v1"))).toBe(16384);
    server("http://localhost:8000/v1/models", {
      data: [{ id: "llama3.1", max_model_len: 32768 }],
    });
    expect(await detectContextTokens(at("http://localhost:8000/v1"))).toBe(32768);
  });

  it("is unknown when no server says, or one is down", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await detectContextTokens(ollama)).toBeUndefined();
  });
});

describe("isLocalEndpoint", () => {
  it("is true only for servers on this machine", () => {
    expect(isLocalEndpoint(ollama)).toBe(true);
    expect(isLocalEndpoint({ baseUrl: "http://127.0.0.1:1234/v1" })).toBe(true);
    expect(isLocalEndpoint({ baseUrl: "https://api.openai.com/v1" })).toBe(false);
    expect(isLocalEndpoint({ baseUrl: "not a url" })).toBe(false);
  });
});

describe("parseEndpoints", () => {
  it("keeps valid entries and survives anything else", () => {
    expect(parseEndpoints(JSON.stringify([ollama, { id: 1 }]))).toEqual([ollama]);
    expect(parseEndpoints("not json")).toEqual([]);
    expect(parseEndpoints(undefined)).toEqual([]);
  });
});
