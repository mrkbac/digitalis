// SPDX-License-Identifier: MPL-2.0

/**
 * What the user typed or saved for a robot, as a WebSocket address and the app's data source for
 * it. Accepts `robot`, `robot:8765`, `192.168.0.7:9090` and whole addresses. Throws for anything
 * else.
 *
 * @param {{ url: string, protocol?: string }} robot
 */
function parseRobotAddress({ url: typed, protocol }) {
  const text = typed.trim();
  const withScheme = /^[a-z]+:\/\//i.test(text) ? text : `ws://${text}`;
  const url = URL.parse(withScheme);
  if (!url?.hostname || !["ws:", "wss:"].includes(url.protocol)) {
    throw new Error(`"${text}" is not the address of a robot, like ws://robot:8765`);
  }
  // foxglove_bridge and rosbridge listen on these ports unless told otherwise
  const isRosbridge = protocol == undefined ? url.port === "9090" : protocol === "rosbridge";
  let { host } = url;
  if (url.port === "" && url.protocol === "ws:") {
    // Port 80 is only used when typed. URL drops it, so the address says it itself
    host += /^ws:\/\/[^/?]*:80(?![^/?])/i.test(withScheme)
      ? ":80"
      : isRosbridge
        ? ":9090"
        : ":8765";
  }
  return {
    url: `${url.protocol}//${host}${url.pathname}${url.search}`,
    host,
    dataSource: isRosbridge ? "rosbridge-websocket" : "foxglove-websocket",
  };
}

/** Whether a saved robot has an address that can be opened. */
function isValidRobot(robot) {
  try {
    parseRobotAddress(robot);
    return true;
  } catch {
    return false;
  }
}

module.exports = { isValidRobot, parseRobotAddress };
