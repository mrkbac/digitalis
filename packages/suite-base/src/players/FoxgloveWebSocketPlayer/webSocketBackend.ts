// SPDX-License-Identifier: MPL-2.0

import type { IWebSocket } from "@digitalis/suite-base/players/FoxgloveWebSocketPlayer/protocol/protocol";
import type { LiveConnectionBackend } from "@digitalis/suite-base/players/LiveConnectionBackend";
import WorkerMessageSocket from "@digitalis/suite-base/players/WorkerMessageSocket";

import ExtensionProxySocket, { needsExtensionProxy } from "./ExtensionProxySocket";
import { canUpgradeToWebTransport, UpgradingSocket } from "./webTransportUpgrade";

function openWebSocket(url: string, protocols: string[]): IWebSocket {
  if (needsExtensionProxy(url)) {
    return new ExtensionProxySocket(url, protocols);
  }
  if (typeof Worker !== "undefined") {
    return new WorkerMessageSocket(
      new Worker(new URL("./worker", import.meta.url)),
      url,
      protocols,
    );
  }
  return new WebSocket(url, protocols) as IWebSocket;
}

export const webSocketBackend: LiveConnectionBackend = {
  open(url, protocols, directHost) {
    const socket = openWebSocket(url, protocols);
    return canUpgradeToWebTransport(url, directHost)
      ? new UpgradingSocket(url, socket, directHost)
      : socket;
  },
};
