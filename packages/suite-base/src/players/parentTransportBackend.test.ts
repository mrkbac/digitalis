// SPDX-License-Identifier: MPL-2.0

import { createParentTransportBackend } from "./parentTransportBackend";
import type { FromParentTransport, ToParentTransport } from "./parentTransportBackend";

/** A backend on one end of a port, and the page that owns the connection on the other. */
function setup() {
  const { port1, port2 } = new MessageChannel();
  const received: ToParentTransport[] = [];
  port2.onmessage = (event: MessageEvent<ToParentTransport>) => {
    received.push(event.data);
  };
  const backend = createParentTransportBackend(port1);
  onTestFinished(() => {
    port1.close();
    port2.close();
  });
  const answer = (message: FromParentTransport) => {
    port2.postMessage(message);
  };
  return { backend, received, answer };
}

function listen(socket: ReturnType<ReturnType<typeof setup>["backend"]["open"]>) {
  const events: unknown[] = [];
  socket.onopen = () => events.push(["open", socket.protocol]);
  socket.onmessage = ({ data }) => events.push(["message", data]);
  socket.onerror = (event) => events.push(["error", (event as { error: Error }).error.message]);
  socket.onclose = (event) => events.push(["close", (event as { code: number }).code]);
  return events;
}

describe("createParentTransportBackend", () => {
  it("connects over the port and passes frames both ways", async () => {
    const { backend, received, answer } = setup();
    const socket = backend.open("robot://demo", ["foxglove.sdk.v1"]);
    const events = listen(socket);

    answer({ type: "open", protocol: "foxglove.sdk.v1" });
    answer({ type: "message", data: "{}" });
    answer({ type: "message", data: new Uint8Array([1, 2]).buffer });
    answer({ type: "error", message: "lost packets" });
    await vi.waitFor(() => {
      expect(events).toEqual([
        ["open", "foxglove.sdk.v1"],
        ["message", "{}"],
        ["message", new Uint8Array([1, 2]).buffer],
        ["error", "lost packets"],
      ]);
    });

    const bytes = new Uint8Array([9, 8, 7]);
    socket.send("text");
    socket.send(bytes.subarray(1));
    await vi.waitFor(() => {
      expect(received).toEqual([
        { type: "connect", url: "robot://demo", protocols: ["foxglove.sdk.v1"] },
        { type: "send", data: "text" },
        { type: "send", data: new Uint8Array([8, 7]).buffer },
      ]);
    });
    // The caller's buffer is still its own
    expect(bytes).toEqual(new Uint8Array([9, 8, 7]));
  });

  it("opens a new connection on the same port after the owner closed the last one", async () => {
    const { backend, received, answer } = setup();
    const first = backend.open("robot://demo", []);
    const events = listen(first);
    answer({ type: "close", code: 1006 });
    await vi.waitFor(() => {
      expect(events).toEqual([["close", 1006]]);
    });
    expect(() => {
      first.send("late");
    }).toThrow("closed");

    const secondEvents = listen(backend.open("robot://demo", []));
    answer({ type: "open" });
    await vi.waitFor(() => {
      expect(secondEvents).toEqual([["open", ""]]);
    });
    expect(events).toHaveLength(1);
    expect(received.map(({ type }) => type)).toEqual(["connect", "connect"]);
  });

  it("keeps a late answer to a close away from the next connection", async () => {
    const { backend, received, answer } = setup();
    const first = backend.open("robot://demo", []);
    const events = listen(first);
    first.close();
    expect(events).toEqual([]);
    await vi.waitFor(() => {
      expect(events).toEqual([["close", 1000]]);
    });

    const secondEvents = listen(backend.open("robot://demo", []));
    // A busy owner gets to its messages only now, in order
    answer({ type: "open" });
    answer({ type: "close", code: 1000 });
    answer({ type: "open", protocol: "second" });
    await vi.waitFor(() => {
      expect(secondEvents).toEqual([["open", "second"]]);
    });
    expect(events).toHaveLength(1);
    expect(received.map(({ type }) => type)).toEqual(["connect", "close", "connect"]);
  });
});
