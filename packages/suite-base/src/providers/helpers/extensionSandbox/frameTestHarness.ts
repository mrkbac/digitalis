// SPDX-License-Identifier: MPL-2.0

import FRAME_RUNTIME from "./frameRuntime.js?raw";

const RECEIVER_URL = "blob:receiver";

/**
 * jsdom runs no scripts in frames. This runs the frame's script in the window of every extension
 * frame, and the courier's worker script on this thread.
 */
export async function installFrameHarness(): Promise<void> {
  const workerScope: { onmessage?: (event: { data: unknown }) => void } = {};
  vi.stubGlobal("self", workerScope);
  await import("./bufferCourier.worker");
  vi.stubGlobal("self", window);
  vi.stubGlobal(
    "Worker",
    class {
      readonly #isReceiver: boolean;
      public onmessage?: (event: { data: unknown }) => void;

      public constructor(url: URL | string) {
        this.#isReceiver = url === RECEIVER_URL;
      }

      public postMessage(data: unknown, transfer: Transferable[]): void {
        if (!this.#isReceiver) {
          workerScope.onmessage?.({ data });
          return;
        }
        // The frame's own worker hands on what arrives on the port
        (transfer[0] as MessagePort).onmessage = (event) => this.onmessage?.(event);
      }
    },
  );
  vi.stubGlobal(
    "URL",
    class extends URL {
      public static override createObjectURL = () => RECEIVER_URL;
      public static override revokeObjectURL = () => {};
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new Uint8Array([0]))),
  );
  vi.stubGlobal("FontFace", vi.fn());

  const seen = new WeakSet<Window>();
  // On the way down, so before the app's own listener connects to the frame
  document.addEventListener(
    "load",
    ({ target }) => {
      const frame = (target as HTMLIFrameElement).contentWindow;
      if (!frame || seen.has(frame)) {
        return;
      }
      seen.add(frame);
      // jsdom doesn't load srcdoc either
      frame.document.body.innerHTML = '<div id="panel"></div>';
      frame.document.body.dataset.appOrigin = window.location.origin;
      Object.defineProperty(frame.document, "fonts", { value: new Set() });
      frame.postMessage = ((_message: unknown, _origin: string, ports: MessagePort[]) => {
        frame.dispatchEvent(
          Object.assign(new Event("message"), { origin: window.location.origin, ports }),
        );
      }) as typeof frame.postMessage;
      Object.defineProperty(frame, "parent", { value: window });
      // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func
      new Function("window", "document", "self", FRAME_RUNTIME)(frame, frame.document, globalThis);
    },
    true,
  );
}
