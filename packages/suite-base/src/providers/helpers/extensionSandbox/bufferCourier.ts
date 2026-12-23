// SPDX-License-Identifier: MPL-2.0

export type CourierRequest =
  | { type: "open"; frame: number; port: MessagePort }
  | { type: "close"; frame: number }
  | { type: "hold"; id: number; buffer: ArrayBuffer }
  | { type: "send"; id: number; frame: number }
  | { type: "drop"; id: number };

/** Buffers from this size on go through the worker; smaller ones are cheaper to send along. */
export const LARGE_BUFFER_BYTES = 64 * 1024;

/** How long a buffer waits in the worker for another panel that shows the same message */
const HOLD_MS = 1000;
const MAX_HELD_BYTES = 256 * 1024 * 1024;

type HeldBuffer = { id: number; bytes: number; lastUse: number };

export type CourierWorker = Pick<Worker, "postMessage">;

const createWorker = (): CourierWorker =>
  new Worker(new URL("./bufferCourier.worker", import.meta.url));

/**
 * Brings large buffers to the extensions' frames. Messages are shared by all panels, so their
 * buffers can only be copied; a copy per frame on the app's thread would stall it when several
 * panels show the same image. This makes one copy, and a worker sends it to every frame. Several
 * workers that share the copy are not faster, and take far more memory.
 */
export class BufferCourier {
  readonly #createWorker: () => CourierWorker;
  #worker: CourierWorker | undefined;
  #nextId = 1;
  readonly #idByView = new WeakMap<ArrayBufferView, HeldBuffer>();
  /** Least recently used first */
  readonly #held = new Map<number, HeldBuffer>();
  #heldBytes = 0;
  #isSweepScheduled = false;

  public constructor(create: () => CourierWorker = createWorker) {
    this.#createWorker = create;
  }

  /** @returns the frame's id for `send`, and the port to hand to the frame */
  public openFrame(): { frame: number; port: MessagePort } {
    const { port1, port2 } = new MessageChannel();
    const frame = this.#nextId++;
    this.#post({ type: "open", frame, port: port1 }, [port1]);
    return { frame, port: port2 };
  }

  public closeFrame(frame: number): void {
    this.#post({ type: "close", frame });
  }

  /** Send the bytes of `view` to `frame`. @returns the id the frame receives them under */
  public send(view: ArrayBufferView, frame: number): number {
    let entry = this.#idByView.get(view);
    if (!entry || !this.#held.has(entry.id)) {
      const buffer = new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice().buffer;
      entry = { id: this.#nextId++, bytes: view.byteLength, lastUse: 0 };
      this.#idByView.set(view, entry);
      this.#heldBytes += entry.bytes;
      this.#post({ type: "hold", id: entry.id, buffer }, [buffer]);
    }
    entry.lastUse = performance.now();
    this.#held.delete(entry.id);
    this.#held.set(entry.id, entry);
    this.#post({ type: "send", id: entry.id, frame });
    this.#dropUnused();
    return entry.id;
  }

  #dropUnused(): void {
    const now = performance.now();
    for (const { id, bytes, lastUse } of this.#held.values()) {
      if (this.#heldBytes <= MAX_HELD_BYTES && now - lastUse < HOLD_MS) {
        break;
      }
      this.#held.delete(id);
      this.#heldBytes -= bytes;
      this.#post({ type: "drop", id });
    }
    if (this.#held.size > 0 && !this.#isSweepScheduled) {
      this.#isSweepScheduled = true;
      setTimeout(() => {
        this.#isSweepScheduled = false;
        this.#dropUnused();
      }, HOLD_MS);
    }
  }

  #post(request: CourierRequest, transfer: Transferable[] = []): void {
    this.#worker ??= this.#createWorker();
    this.#worker.postMessage(request, transfer);
  }
}
