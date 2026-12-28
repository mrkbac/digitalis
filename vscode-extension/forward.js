// SPDX-License-Identifier: MPL-2.0

const net = require("node:net");

/**
 * Passes connections to a free port of this machine on to `target`.
 *
 * @param {{ host: string, port: number }} target
 * @returns {Promise<{ port: number, dispose: () => void }>}
 */
async function forwardTo(target) {
  const sockets = new Set();
  const server = net.createServer((client) => {
    const robot = net.connect(target);
    for (const [from, to] of [
      [client, robot],
      [robot, client],
    ]) {
      sockets.add(from);
      from.setNoDelay(true);
      from.pipe(to);
      from.on("error", () => to.destroy());
      from.on("close", () => {
        sockets.delete(from);
        to.destroy();
      });
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    port: server.address().port,
    dispose: () => {
      server.close();
      for (const socket of sockets) {
        socket.destroy();
      }
    },
  };
}

module.exports = { forwardTo };
