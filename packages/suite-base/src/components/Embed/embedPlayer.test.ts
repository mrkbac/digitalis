/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import McapLocalDataSourceFactory from "@digitalis/suite-base/dataSources/McapLocalDataSourceFactory";

import { createEmbedPlayer } from "./embedPlayer";

describe("createEmbedPlayer", () => {
  const files = ["a.mcap", "b.mcap"].map((name) =>
    // jsdom lacks it
    Object.defineProperty(new File([], name), "webkitRelativePath", { value: "" }),
  );

  it("compares files side by side when asked to, else merges them", async () => {
    const initialize = vi
      .spyOn(McapLocalDataSourceFactory.prototype, "initialize")
      .mockResolvedValue(undefined);
    await createEmbedPlayer({ type: "file", file: files, compare: true });
    await createEmbedPlayer({ type: "file", file: files });
    expect(initialize.mock.calls).toEqual([
      [{ files, compare: ["a.mcap", "b.mcap"] }],
      [{ files }],
    ]);
  });

  it("says why a comparison can't open", async () => {
    await expect(
      createEmbedPlayer({ type: "file", file: files.slice(0, 1), compare: true }),
    ).rejects.toThrow("at least two files");
  });

  it("says when the host's connection is missing", async () => {
    await expect(
      createEmbedPlayer({
        type: "live",
        protocol: "foxglove-websocket",
        url: "robot://demo",
        transport: "parent",
      }),
    ).rejects.toThrow("needs the foxglove-websocket protocol and a transport");
  });
});
