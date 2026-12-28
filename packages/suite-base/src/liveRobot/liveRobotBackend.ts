// SPDX-License-Identifier: MPL-2.0

import type { LiveConnectionBackend } from "@digitalis/suite-base/players/LiveConnectionBackend";
import { createParentTransportBackend } from "@digitalis/suite-base/players/parentTransportBackend";

/** Connects a player to a simulated robot in a worker, the way the embed page reaches its host's. */
export function createLiveRobotBackend(): LiveConnectionBackend {
  const worker = new Worker(new URL("./liveRobot.worker", import.meta.url));
  const { port1, port2 } = new MessageChannel();
  worker.postMessage(port2, [port2]);
  const backend = createParentTransportBackend(port1);
  return {
    open: (address, protocols) => backend.open(address, protocols),
    dispose() {
      backend.dispose?.();
      worker.terminate();
    },
  };
}
