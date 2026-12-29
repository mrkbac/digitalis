/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

// public/sw-share-target.js runs in the service worker; here `self` is the jsdom window, with a
// fake for the browser's private file storage.

const SCOPE = "https://example.com/";
const BOUNDARY = "----boundary";

let storedFiles: Map<string, Uint8Array> | undefined;
let isDiskFull: boolean;

const folder = {
  getFileHandle: async (name: string) => ({
    createWritable: async () => {
      const pieces: Uint8Array[] = [];
      return {
        write: async (bytes: Uint8Array) => {
          if (isDiskFull) {
            throw new DOMException("Quota exceeded", "QuotaExceededError");
          }
          pieces.push(bytes);
        },
        abort: async () => {},
        close: async () => storedFiles?.set(name, new Uint8Array(Buffer.concat(pieces))),
      };
    },
  }),
};

function part(name: string, content: Uint8Array | string, fileName?: string): Buffer {
  const file = fileName == undefined ? "" : `; filename="${fileName}"`;
  return Buffer.concat([
    Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"${file}\r\n`),
    Buffer.from("Content-Type: application/octet-stream\r\n\r\n"),
    Buffer.from(content),
    Buffer.from("\r\n"),
  ]);
}

/** Posts the parts in pieces of `pieceSize` bytes, and returns where the app is sent. */
async function share(
  parts: Buffer[],
  { pieceSize = 1000, end = `--${BOUNDARY}--\r\n` } = {},
): Promise<string | undefined> {
  const form = Buffer.concat([...parts, Buffer.from(end)]);
  const body = new ReadableStream({
    start(controller) {
      for (let at = 0; at < form.length; at += pieceSize) {
        controller.enqueue(new Uint8Array(form.subarray(at, at + pieceSize)));
      }
      controller.close();
    },
  });
  let response: Promise<Response> | undefined;
  self.dispatchEvent(
    Object.assign(new Event("fetch"), {
      request: {
        method: "POST",
        mode: "navigate",
        url: `${SCOPE}share`,
        headers: new Headers({ "content-type": `multipart/form-data; boundary=${BOUNDARY}` }),
        body,
      },
      respondWith: (answer: Promise<Response>) => {
        response = answer;
      },
    }),
  );
  return (await response)?.headers.get("location") ?? undefined;
}

describe("sw-share-target.js", () => {
  beforeAll(async () => {
    Object.assign(self, { registration: { scope: SCOPE } });
    vi.stubGlobal("navigator", {
      storage: {
        getDirectory: async () => ({
          removeEntry: async () => {
            storedFiles = undefined;
          },
          getDirectoryHandle: async () => {
            storedFiles = new Map();
            return folder;
          },
        }),
      },
    });
    // @ts-expect-error plain script without types
    await import("../public/sw-share-target.js");
  });

  beforeEach(() => {
    storedFiles = undefined;
    isDiskFull = false;
  });

  // Holds what looks like the form's own separators
  const recording = Buffer.from(
    `\x89MCAP\r\n--${BOUNDARY.slice(0, -1)}\r\n\r\n--\r\r\n\0data\r\n`,
    "latin1",
  );

  it.each([1, 2, 7, 64, 100_000])(
    "stores files that arrive in pieces of %i bytes",
    async (size) => {
      const location = await share(
        [
          part("title", "ignored"),
          part("files", recording, "one.mcap"),
          part("files", "", "empty.bag"),
          part("files", "two", "two.mcap"),
        ],
        { pieceSize: size },
      );
      expect(location).toBe(`${SCOPE}?open=shared`);
      expect([...storedFiles!].map(([name, bytes]) => [name, Buffer.from(bytes)])).toEqual([
        ["one.mcap", recording],
        ["empty.bag", Buffer.from("")],
        ["two.mcap", Buffer.from("two")],
      ]);
    },
  );

  it("takes the file name from a path", async () => {
    await share([part("files", "a", "/document/raw:/storage/ä %22x%22.mcap")]);
    expect([...storedFiles!.keys()]).toEqual(["ä _x_.mcap"]);
  });

  it("keeps nothing of a share that failed, and still opens the app", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    isDiskFull = true;
    expect(await share([part("files", "a", "a.mcap")])).toBe(`${SCOPE}?open=shared`);
    expect(storedFiles).toBeUndefined();

    isDiskFull = false;
    await share([part("files", "a", "a.mcap")], { end: "" });
    expect(storedFiles).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(2);
    error.mockClear();
  });

  it("leaves other requests alone", () => {
    const respondWith = vi.fn();
    for (const request of [
      { method: "GET", mode: "navigate", url: `${SCOPE}share` },
      { method: "POST", mode: "cors", url: `${SCOPE}share` },
      { method: "POST", mode: "navigate", url: `${SCOPE}other` },
    ]) {
      self.dispatchEvent(Object.assign(new Event("fetch"), { request, respondWith }));
    }
    expect(respondWith).not.toHaveBeenCalled();
  });
});
