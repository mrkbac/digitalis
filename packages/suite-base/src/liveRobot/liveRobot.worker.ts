// SPDX-License-Identifier: MPL-2.0

import type { ParentTransport } from "@foxglove/embed";

import type {
  FromParentTransport,
  ToParentTransport,
} from "@digitalis/suite-base/players/parentTransportBackend";

import { createRobotServer } from "./robotServer";

/** Runs the robot off the page's thread, behind the same port messages as a host page's. */
globalThis.onmessage = ({ data: port }: MessageEvent<MessagePort>) => {
  const connect = createRobotServer();
  let connection: ParentTransport | undefined;
  const post = (message: FromParentTransport, transfer: Transferable[] = []) => {
    port.postMessage(message, transfer);
  };
  port.onmessage = ({ data }: MessageEvent<ToParentTransport>) => {
    switch (data.type) {
      case "connect":
        connection = connect({
          url: data.url,
          protocols: data.protocols,
          onOpen: (protocol) => {
            post({ type: "open", protocol });
          },
          onMessage: (message) => {
            if (typeof message === "string") {
              post({ type: "message", data: message });
            } else if (message instanceof ArrayBuffer) {
              // The robot makes a buffer of its own for each binary message
              post({ type: "message", data: message }, [message]);
            }
          },
          onError: ({ message }) => {
            post({ type: "error", message });
          },
          onClose: (event) => {
            post({ type: "close", ...event });
          },
        });
        break;
      case "send":
        connection?.send(data.data);
        break;
      case "close":
        connection?.close();
        break;
    }
  };
};
