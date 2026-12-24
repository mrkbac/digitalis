// SPDX-License-Identifier: MPL-2.0

import { parseTailscaleServer } from "./tailscaleServer";

it.each([
  ["https://headscale.example.com", "https://headscale.example.com"],
  [" headscale.example.com/ ", "https://headscale.example.com"],
  ["https://headscale.example.com:443", "https://headscale.example.com"],
  // The browser client drops the port, and can't use a path
  ["https://headscale.example.com:8443", undefined],
  ["headscale.example.com:8443", undefined],
  ["https://example.com/headscale", undefined],
  ["https://example.com/?a", undefined],
  ["https://user@example.com", undefined],
  ["http://headscale.example.com", undefined],
  ["not an address", undefined],
  ["", undefined],
])("parses %j as %j", (address, expected) => {
  expect(parseTailscaleServer(address)).toBe(expected);
});
