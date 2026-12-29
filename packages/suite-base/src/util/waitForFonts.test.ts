// SPDX-License-Identifier: MPL-2.0

import waitForFonts from "./waitForFonts";

describe("waitForFonts", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads italic faces after the others and doesn't wait for them", async () => {
    const started: string[] = [];
    let finishUpright = () => {};
    const upright = {
      style: "normal",
      load: async () => {
        started.push("upright");
        await new Promise<void>((resolve) => {
          finishUpright = resolve;
        });
      },
    };
    const italic = {
      style: "italic",
      load: async () => {
        started.push("italic");
        await new Promise(() => {});
      },
    };
    vi.stubGlobal("document", { fonts: new Set([italic, upright]) });

    const loaded = waitForFonts();
    expect(started).toEqual(["upright"]);
    finishUpright();
    await loaded;
    expect(started).toEqual(["upright", "italic"]);
  });
});
