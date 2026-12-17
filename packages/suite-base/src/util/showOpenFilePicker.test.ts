/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import showOpenFilePicker from "./showOpenFilePicker";

const OPTIONS: OpenFilePickerOptions = {
  multiple: true,
  types: [{ description: "Recordings", accept: { "application/octet-stream": [".mcap", ".bag"] } }],
};

/** What the browser does when the user picks `files` (or cancels, with undefined) */
function answerPicker(files: File[] | undefined): { input: () => HTMLInputElement } {
  let clicked: HTMLInputElement | undefined;
  vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (
    this: HTMLInputElement,
  ) {
    clicked = this;
    expect(this.isConnected).toBe(true);
    if (files) {
      Object.defineProperty(this, "files", { value: files });
      this.dispatchEvent(new Event("change"));
    } else {
      this.dispatchEvent(new Event("cancel"));
    }
  });
  return { input: () => clicked! };
}

describe("showOpenFilePicker", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("picks files with an input where the browser has no showOpenFilePicker", async () => {
    const picked = [new File(["a"], "a.mcap"), new File(["b"], "b.mcap")];
    const { input } = answerPicker(picked);

    await expect(showOpenFilePicker(OPTIONS)).resolves.toEqual(picked.map((file) => ({ file })));
    expect(input().multiple).toBe(true);
    // extensions only: the octet-stream MIME type would let any file through
    expect(input().accept).toBe(".mcap,.bag");
    expect(input().isConnected).toBe(false);
  });

  it("returns nothing when the user cancels the input", async () => {
    answerPicker(undefined);

    await expect(showOpenFilePicker(OPTIONS)).resolves.toEqual([]);
  });

  it("offers every file on touch devices, where iOS greys out unknown extensions", async () => {
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    const { input } = answerPicker([]);

    await showOpenFilePicker(OPTIONS);

    expect(input().accept).toBe("");
  });

  it("returns files with their handles where showOpenFilePicker exists", async () => {
    const file = new File(["a"], "a.mcap");
    const handle = { getFile: async () => file } as unknown as FileSystemFileHandle;
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([handle]));

    await expect(showOpenFilePicker(OPTIONS)).resolves.toEqual([{ file, handle }]);
  });

  it("returns nothing when the user cancels showOpenFilePicker", async () => {
    vi.stubGlobal(
      "showOpenFilePicker",
      // a browser's DOMException is an Error; jsdom's isn't
      vi.fn().mockRejectedValue(Object.assign(new Error("cancelled"), { name: "AbortError" })),
    );

    await expect(showOpenFilePicker(OPTIONS)).resolves.toEqual([]);
  });
});
