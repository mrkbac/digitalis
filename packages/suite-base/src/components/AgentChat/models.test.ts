// SPDX-License-Identifier: MPL-2.0

import {
  defaultModel,
  formatContext,
  formatPrice,
  listToolModels,
  recommendedModels,
  toModelInfo,
} from "./models";

const model = (id: string, created: number, prompt = "0.000003", completion = "0.000015") =>
  toModelInfo({
    id,
    name: `Maker: ${id}`,
    created,
    context_length: 200_000,
    pricing: { prompt, completion },
  });

describe("models", () => {
  const free = model("nvidia/nemotron-3-ultra-550b-a55b:free", 1, "0", "0");
  const models = [
    model("anthropic/claude-sonnet-4", 1),
    model("anthropic/claude-sonnet-5", 2),
    free,
    model("some/other-model", 3),
  ];

  it("recommends the preferred free model first, then the newest of each family", () => {
    expect(recommendedModels(models).map((m) => m.id)).toEqual([
      free.id,
      "anthropic/claude-sonnet-5",
    ]);
    expect(defaultModel(models)).toBe(free);
  });

  it("defaults to any free model before a paid recommendation", () => {
    const otherFree = model("some/model:free", 1, "0", "0");
    expect(defaultModel([models[1]!, otherFree])).toBe(otherFree);
  });

  it("formats price and context", () => {
    expect(formatPrice(models[0]!)).toBe("$3 / $15");
    expect(formatContext(200_000)).toBe("200K");
    expect(free.provider).toBe("Maker");
  });

  it("recommends the cheap tier of a family too, once", () => {
    const listed = recommendedModels([
      model("openai/gpt-7-luna", 2, "0.00000005", "0.00000025"),
      model("openai/gpt-7-pro", 1),
    ]);
    expect(listed.map((m) => m.id)).toEqual(["openai/gpt-7-luna"]);
    const both = recommendedModels([
      model("openai/gpt-7-luna", 1, "0.00000005", "0.00000025"),
      model("openai/gpt-7-pro", 2),
    ]);
    expect(both.map((m) => m.id)).toEqual(["openai/gpt-7-pro", "openai/gpt-7-luna"]);
  });

  it("still lists models when the no-retention list fails", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      (url as string).includes("/endpoints/zdr")
        ? new Response("", { status: 500 })
        : Response.json({
            data: [{ id: "a/b", name: "A: B", created: 1, supported_parameters: ["tools"] }],
          }),
    );
    const listed = await listToolModels();
    expect(listed.map((m) => [m.id, m.zdr])).toEqual([["a/b", false]]);
    vi.restoreAllMocks();
  });
});
