/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { readFileSync } from "node:fs";
import path from "node:path";

import { canInstallProxyExtension, checkProxyExtension, proxyExtension } from "./proxyExtension";

type Handler = (...args: unknown[]) => void;

const extensionFile = (name: string) =>
  readFileSync(path.join(import.meta.dirname, "../../../../chrome-extension", name), "utf8");

const event = () => {
  const handlers: Handler[] = [];
  return {
    addListener: (handler: Handler) => handlers.push(handler),
    emit: (...args: unknown[]) => {
      handlers.forEach((handler) => {
        handler(...args);
      });
    },
  };
};

/** Runs the real scripts of the extension, with just enough of `chrome` to connect them. */
function installExtension({ isOrphaned = false } = {}) {
  const onConnect = event();
  const connect = ({ name }: { name: string }) => {
    if (isOrphaned) {
      throw new Error("Extension context invalidated.");
    }
    const [page, worker] = [0, 1].map(() => ({ onMessage: event(), onDisconnect: event() }));
    const end = (own: typeof page, other: typeof page) => ({
      name,
      sender: { origin: "https://digitalis.marko.im" },
      onMessage: own!.onMessage,
      onDisconnect: own!.onDisconnect,
      postMessage: (msg: unknown) => {
        queueMicrotask(() => {
          other!.onMessage.emit(msg);
        });
      },
      disconnect: () => {
        queueMicrotask(() => {
          other!.onDisconnect.emit();
        });
      },
    });
    onConnect.emit(end(worker, page));
    return end(page, worker);
  };
  const chrome = {
    runtime: { onConnect, connect, getManifest: () => JSON.parse(extensionFile("manifest.json")) },
  };
  const messages = event();
  const page = {
    addEventListener: (_type: string, handler: Handler) => messages.addListener(handler),
  };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func
  new Function("chrome", extensionFile("background.js"))(chrome);
  // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func
  new Function("chrome", "window", "location", extensionFile("content.js"))(chrome, page, {
    origin: "page",
  });
  return (data: unknown, ports: MessagePort[]) => {
    messages.emit({ source: page, origin: "page", data, ports });
  };
}

function mockPage(...copies: ReturnType<typeof installExtension>[]) {
  vi.spyOn(window, "postMessage").mockImplementation(((
    data: unknown,
    _origin: string,
    ports: MessagePort[],
  ) => {
    copies.forEach((copy) => {
      copy(data, ports);
    });
  }) as typeof window.postMessage);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("checkProxyExtension", () => {
  it("finds the extension without opening a socket", async () => {
    const webSocket = vi.fn();
    vi.stubGlobal("WebSocket", webSocket);
    mockPage(installExtension());
    await expect(checkProxyExtension()).resolves.toBe("working");
    expect(webSocket).not.toHaveBeenCalled();
  });

  it("lets connections use the extension again after one gave up too soon", async () => {
    proxyExtension.isMissing = true;
    mockPage(installExtension());
    await checkProxyExtension();
    expect(proxyExtension.isMissing).toBe(false);
  });

  it("notices two copies", async () => {
    mockPage(installExtension(), installExtension());
    await expect(checkProxyExtension()).resolves.toBe("duplicate");
  });

  it("asks for a reload after an update or removal", async () => {
    mockPage(installExtension({ isOrphaned: true }));
    await expect(checkProxyExtension()).resolves.toBe("needsReload");
  });

  it("says when nothing answers", async () => {
    vi.useFakeTimers();
    mockPage();
    const result = checkProxyExtension();
    await vi.advanceTimersByTimeAsync(1000);
    await expect(result).resolves.toBe("notFound");
  });

  it("says when only the page's part answers", async () => {
    mockPage((_data, [port]) => {
      port!.postMessage({ ev: "attached" });
      port!.postMessage({ ev: "close", code: 1006, reason: "Proxy disconnected" });
    });
    await expect(checkProxyExtension()).resolves.toBe("notResponding");
  });
});

describe("canInstallProxyExtension", () => {
  const WEBKIT = "AppleWebKit/537.36 (KHTML, like Gecko)";
  it.each([
    ["Chrome", `Mozilla/5.0 (X11; Linux x86_64) ${WEBKIT} Chrome/143.0.0.0 Safari/537.36`, true],
    [
      "Edge",
      `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`,
      true,
    ],
    [
      "Chrome on Android",
      `Mozilla/5.0 (Linux; Android 10; K) ${WEBKIT} Chrome/143.0.0.0 Mobile Safari/537.36`,
      false,
    ],
    [
      "Chrome on iPhone",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1",
      false,
    ],
    ["Firefox", "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0", false],
  ])("%s: %s → %s", (_name, userAgent, expected) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    expect(canInstallProxyExtension()).toBe(expected);
  });
});
