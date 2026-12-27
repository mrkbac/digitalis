// SPDX-License-Identifier: MPL-2.0

import {
  needsHttpProxy,
  proxiedFetch,
  resetHttpProxyForTests,
  setHttpProxyChannel,
} from "./httpProxy";

const ORIGIN = "https://digitalis.marko.im";

/** Plays the extension's content script on the far end of a worker channel port. */
type ProxyRequest = {
  url: string;
  method: string;
  headers: [string, string][];
  body?: string | ArrayBuffer;
};

function fakeExtension(
  respond: (request: ProxyRequest, port: MessagePort) => void,
): MessageChannel {
  const channel = new MessageChannel();
  channel.port2.onmessage = ({ data, ports }: MessageEvent<ProxyRequest>) => {
    const port = ports[0]!;
    port.postMessage({ ev: "attached", body: true });
    respond(data, port);
  };
  setHttpProxyChannel(channel.port1);
  return channel;
}

describe("needsHttpProxy", () => {
  beforeEach(() => {
    setHttpProxyChannel(new MessageChannel().port1);
  });
  afterEach(() => {
    resetHttpProxyForTests();
  });

  it.each([
    ["http://robot.example/a.mcap", ORIGIN, true],
    ["http://10.0.0.5:8080/catalog.json", ORIGIN, true],
    ["https://robot.example/a.mcap", ORIGIN, false],
    ["http://localhost:8080/a.mcap", ORIGIN, false],
    ["http://127.0.0.1:8080/a.mcap", ORIGIN, false],
    ["http://robot.example/a.mcap", "http://digitalis.marko.im", false],
    ["http://robot.example/a.mcap", "https://preview.example", false],
    ["/relative.mcap", ORIGIN, false],
  ])("%s from %s → %s", (url, origin, expected) => {
    expect(needsHttpProxy(url, origin)).toBe(expected);
  });

  it("is false in a worker without a channel", () => {
    resetHttpProxyForTests();
    expect(needsHttpProxy("http://robot.example/a.mcap", ORIGIN)).toBe(false);
  });
});

describe("proxiedFetch", () => {
  beforeEach(() => {
    vi.stubGlobal("location", { origin: ORIGIN, href: `${ORIGIN}/` });
  });
  afterEach(() => {
    resetHttpProxyForTests();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("streams a ranged response through the extension", async () => {
    const channel = fakeExtension((request, port) => {
      expect(request.url).toBe("http://robot.example/a.mcap");
      expect(request.headers).toEqual([["range", "bytes=0-3"]]);
      port.postMessage({
        ev: "head",
        status: 206,
        statusText: "Partial Content",
        headers: [["content-range", "bytes 0-3/10"]],
      });
      const first = new Uint8Array([1, 2]).buffer;
      const second = new Uint8Array([3, 4]).buffer;
      port.postMessage({ ev: "chunk", data: first }, [first]);
      port.postMessage({ ev: "chunk", data: second }, [second]);
      port.postMessage({ ev: "end" });
    });

    const response = await proxiedFetch("http://robot.example/a.mcap", {
      headers: { range: "bytes=0-3" },
    });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 0-3/10");
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3, 4]);
    channel.port2.close();
  });

  it.each([
    ["no address (extension 1.4 and older)", undefined, "", false],
    ["the requested address", "http://robot.example/a", "http://robot.example/a", false],
    ["another address", "https://cdn.example/a", "https://cdn.example/a", true],
  ])("gives the response's address: %s", async (_name, sent, url, redirected) => {
    const channel = fakeExtension((_request, port) => {
      port.postMessage({
        ev: "head",
        status: 200,
        statusText: "OK",
        headers: [],
        url: sent,
        redirected,
      });
      port.postMessage({ ev: "end" });
    });
    const response = await proxiedFetch("http://robot.example/a");
    expect(response).toMatchObject({ url, redirected });
    channel.port2.close();
  });

  it("forwards a text request body and streams the answer as it arrives", async () => {
    let request: ProxyRequest | undefined;
    let port: MessagePort | undefined;
    const channel = fakeExtension((req, p) => {
      request = req;
      port = p;
      p.postMessage({ ev: "head", status: 200, statusText: "OK", headers: [] });
      const chunk = new TextEncoder().encode("data: 1\n\n").buffer;
      p.postMessage({ ev: "chunk", data: chunk }, [chunk]);
    });
    const response = await proxiedFetch("http://gpu-box:11434/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"stream":true}',
    });
    expect(request).toMatchObject({
      method: "POST",
      headers: [["content-type", "application/json"]],
      body: '{"stream":true}',
    });
    const reader = response.body!.getReader();
    // The first event is readable before the server ends the stream
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: 1\n\n");
    port!.postMessage({ ev: "end" });
    expect((await reader.read()).done).toBe(true);
    channel.port2.close();
  });

  it("forwards a binary request body as bytes", async () => {
    let request: ProxyRequest | undefined;
    const channel = fakeExtension((req, port) => {
      request = req;
      port.postMessage({ ev: "head", status: 204, statusText: "No Content", headers: [] });
    });
    await proxiedFetch("http://robot.example/upload", {
      method: "PUT",
      body: new Uint8Array([1, 2, 3]),
    });
    expect([...new Uint8Array(request!.body as ArrayBuffer)]).toEqual([1, 2, 3]);
    channel.port2.close();
  });

  it("refuses to send a body through an extension that would drop it", async () => {
    const commands = vi.fn();
    const channel = new MessageChannel();
    channel.port2.onmessage = ({ ports }: MessageEvent) => {
      const port = ports[0]!;
      port.onmessage = ({ data }: MessageEvent<{ cmd: string }>) => {
        commands(data.cmd);
      };
      port.postMessage({ ev: "attached" }); // 1.3: no body flag
    };
    setHttpProxyChannel(channel.port1);
    await expect(
      proxiedFetch("http://gpu-box:11434/v1/chat/completions", { method: "POST", body: "{}" }),
    ).rejects.toThrow("Update the Digitalis proxy extension to version 1.4");
    await vi.waitFor(() => {
      expect(commands).toHaveBeenCalledWith("abort");
    });
    channel.port2.close();
  });

  it("tells the extension to stop when the request is aborted", async () => {
    const aborted = vi.fn();
    const channel = fakeExtension((_request, port) => {
      port.onmessage = ({ data }: MessageEvent<{ cmd: string }>) => {
        aborted(data.cmd);
      };
      port.postMessage({ ev: "head", status: 200, statusText: "OK", headers: [] });
    });
    const controller = new AbortController();
    const response = await proxiedFetch("http://gpu-box:11434/v1/chat/completions", {
      method: "POST",
      body: "{}",
      signal: controller.signal,
    });
    const read = response.text();
    controller.abort();
    await expect(read).rejects.toThrow();
    await vi.waitFor(() => {
      expect(aborted).toHaveBeenCalledWith("abort");
    });
    channel.port2.close();
  });

  it("rejects with a TypeError when the extension's fetch fails", async () => {
    const channel = fakeExtension((_request, port) => {
      port.postMessage({ ev: "error", message: "Failed to fetch" });
    });
    await expect(proxiedFetch("http://robot.example/a.mcap")).rejects.toThrow(TypeError);
    channel.port2.close();
  });

  it("falls back to a direct fetch when no extension answers", async () => {
    vi.useFakeTimers();
    setHttpProxyChannel(new MessageChannel().port1); // nobody listens on the other end
    const direct = vi.fn(async () => new Response("direct"));
    vi.stubGlobal("fetch", direct);

    const response = proxiedFetch("http://robot.example/a.mcap");
    await vi.advanceTimersByTimeAsync(1000);
    expect(await (await response).text()).toBe("direct");
    // Later requests skip the proxy
    expect(needsHttpProxy("http://robot.example/a.mcap")).toBe(false);
  });
});
