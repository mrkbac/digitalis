// SPDX-License-Identifier: MPL-2.0

import { CsvIterableSource } from "./CsvIterableSource";
import { initialize } from "./CsvIterableSourceWorker.worker";

vi.mock("@foxglove/comlink", () => ({
  expose: vi.fn(),
  proxy: vi.fn((value) => value),
  transferHandlers: { set: vi.fn() },
}));
vi.mock("./CsvIterableSource");

describe("initialize", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("downloads remote files and keeps their names", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("time,speed\n1,2\n")),
    );
    await initialize({ url: "https://example.com/a%20b/run%201.csv?token=x" });
    const [file] = vi.mocked(CsvIterableSource).mock.lastCall![0];
    expect(file!.name).toBe("run 1.csv");
    await expect(file!.text()).resolves.toBe("time,speed\n1,2\n");
  });

  it("explains why a server can't be read", async () => {
    vi.stubGlobal("location", new URL("https://app.example/"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.mode === "no-cors") {
          return new Response();
        }
        throw new TypeError("Failed to fetch");
      }),
    );
    await expect(initialize({ url: "https://example.com/100%.csv" })).rejects.toThrow(/CORS/);
  });

  it("reports a missing file", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(undefined, { status: 404 })),
    );
    await expect(initialize({ url: "https://example.com/run.csv" })).rejects.toThrow("404");
  });
});
