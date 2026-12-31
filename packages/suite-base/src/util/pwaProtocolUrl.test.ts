// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { parseAppURLState } from "./appURLState";
import { keepOpenSource, pwaProtocolUrl } from "./pwaProtocolUrl";

const appURL = new URL("https://example.com/studio/?ds=old#old");
const callback = (protocol: string) =>
  `https://example.com/studio/?protocol=${encodeURIComponent(protocol)}`;

describe("pwaProtocolUrl", () => {
  it("decodes once, preserves repeated URLs and signed query parameters, and uses the app path", () => {
    const remoteURL = "https://data.example/one,1.mcap?token=a%2Fb,https://example.com&part=2";
    const protocol = new URL("web+digitalis://open");
    protocol.searchParams.append("ds", "remote-file");
    protocol.searchParams.append("ds.url", remoteURL);
    protocol.searchParams.append("ds.url", "https://data.example/two.mcap");
    protocol.searchParams.append("time", "123");
    const result = pwaProtocolUrl(callback(protocol.href), appURL)!;
    expect(result.origin + result.pathname).toBe("https://example.com/studio/");
    expect(result.hash).toBe("");
    expect(parseAppURLState(result)).toMatchObject({
      ds: "remote-file",
      dsParamsArray: { urls: [remoteURL, "https://data.example/two.mcap"] },
      time: { sec: 123, nsec: 0 },
    });
  });

  it("supports session bundles, layouts and websocket connections", () => {
    for (const query of [
      "mcap-bundle=session-123",
      "layoutUrl=https%3A%2F%2Fexample.com%2Flayout.json",
      "ds=foxglove-websocket&ds.url=wss%3A%2F%2Fexample.com",
    ]) {
      expect(pwaProtocolUrl(callback(`web+digitalis://open/?${query}`), appURL)?.search).toBe(
        `?${query}`,
      );
    }
  });

  it("still opens links with the former name", () => {
    expect(pwaProtocolUrl(callback("web+lichtblick://open?time=1"), appURL)?.search).toBe(
      "?time=1",
    );
  });

  it.each([
    "not a URL",
    "digitalis://open?ds=remote-file",
    "javascript:alert(1)",
    "web+digitalis://signin-complete?ds=test",
    "web+digitalis://open/path?ds=test",
    "web+digitalis://user:password@open?ds=test",
    "web+digitalis://open:123?ds=test",
    "web+digitalis://open?ds=test#fragment",
    "web+digitalis://open?openIn=desktop",
    "web+digitalis://open?ds.__proto__=x",
    "web+digitalis://open?ds.constructor=x",
    "web+digitalis://open?layoutUrl=javascript:alert(1)",
    "web+digitalis://open?ds.url=file:///tmp/data.mcap",
    "web+digitalis://open?ds.url=https://user:password@example.com/data.mcap",
    "web+digitalis://open?ds.url=not-a-url",
    "web+digitalis://open?ds.url=https://example.com/a.mcap&ds.url=javascript:alert(1)",
  ])("rejects unsafe or unsupported input: %s", (protocol) => {
    expect(pwaProtocolUrl(callback(protocol), appURL)).toBeUndefined();
  });

  it.each([
    "https://other.example/studio/?protocol=web%2Bdigitalis%3A%2F%2Fopen",
    "https://example.com/other/?protocol=web%2Bdigitalis%3A%2F%2Fopen",
    "https://example.com/studio/?protocol=web%2Bdigitalis%3A%2F%2Fopen&protocol=duplicate",
    "https://example.com/studio/?ds=remote-file",
    "not a URL",
  ])("rejects callbacks outside the app endpoint or without one protocol: %s", (url) => {
    expect(pwaProtocolUrl(url, appURL)).toBeUndefined();
  });
});

describe("keepOpenSource", () => {
  const openURL = new URL(
    "https://example.com/?ds=remote-file&ds.url=https://a.example/1.mcap&ds.url=https://a.example/2.mcap&time=1",
  );

  it("keeps the open source for a launch that only has a time", () => {
    const shown = keepOpenSource(new URL("https://example.com/?time=2"), openURL);
    expect(parseAppURLState(shown)).toEqual({
      ds: "remote-file",
      dsParamsArray: { urls: ["https://a.example/1.mcap", "https://a.example/2.mcap"] },
      time: { sec: 2, nsec: 0 },
    });
  });

  it.each(["ds=sample-demo&time=2", "mcap-bundle=session-123"])(
    "shows only the launch's own source for %s",
    (query) => {
      const url = new URL(`https://example.com/?${query}`);
      expect(keepOpenSource(url, openURL).search).toBe(url.search);
    },
  );
});
