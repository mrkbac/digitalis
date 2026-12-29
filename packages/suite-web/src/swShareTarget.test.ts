/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

// public/sw-share-target.js runs in the service worker; here `self` is the jsdom window, with a
// fake for the browser's private file storage.

const SCOPE = "https://example.com/";
const BOUNDARY = "----boundary";

/** The files of each share, by the name of its folder. */
const shares = new Map<string, Map<string, Uint8Array>>();
let isDiskFull: boolean;

const sharesFolder = {
  async *keys() {
    yield* [...shares.keys()];
  },
  removeEntry: async (id: string) => {
    shares.delete(id);
  },
  getDirectoryHandle: async (id: string) => {
    const files = new Map<string, Uint8Array>();
    shares.set(id, files);
    return {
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
            close: async () => files.set(name, new Uint8Array(Buffer.concat(pieces))),
          };
        },
      }),
    };
  },
};

/** The files of the share that the app is sent to. */
function filesAt(location: string | undefined): Map<string, Uint8Array> | undefined {
  const url = new URL(location!);
  expect(url.href.startsWith(`${SCOPE}?open=shared`)).toBe(true);
  return shares.get(url.searchParams.get("share") ?? "");
}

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
  {
    pieceSize = 1000,
    end = `--${BOUNDARY}--\r\n`,
    arrived = Promise.resolve(),
    pauseAt = parts.length,
    resumed = Promise.resolve(),
  } = {},
): Promise<string | undefined> {
  const beforePause = Buffer.concat(parts.slice(0, pauseAt));
  const afterPause = Buffer.concat([...parts.slice(pauseAt), Buffer.from(end)]);
  const body = new ReadableStream({
    async start(controller) {
      const send = (form: Buffer) => {
        for (let at = 0; at < form.length; at += pieceSize) {
          controller.enqueue(new Uint8Array(form.subarray(at, at + pieceSize)));
        }
      };
      send(beforePause);
      await resumed;
      send(afterPause);
      await arrived;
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
        getDirectory: async () => ({ getDirectoryHandle: async () => sharesFolder }),
      },
    });
    // @ts-expect-error plain script without types
    await import("../public/sw-share-target.js");
  });

  beforeEach(() => {
    shares.clear();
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
      expect([...filesAt(location)!].map(([name, bytes]) => [name, Buffer.from(bytes)])).toEqual([
        ["one.mcap", recording],
        ["empty.bag", Buffer.from("")],
        ["two.mcap", Buffer.from("two")],
      ]);
    },
  );

  it("takes the file name from a path", async () => {
    const location = await share([part("files", "a", "/document/raw:/storage/ä %22x%22.mcap")]);
    expect([...filesAt(location)!.keys()]).toEqual(["ä _x_.mcap"]);
  });

  it("keeps files with the same name apart", async () => {
    const location = await share([
      part("files", "1", "a.mcap"),
      part("files", "2", "a.mcap"),
      part("files", "3", "a.mcap"),
    ]);
    expect(
      [...filesAt(location)!].map(([name, bytes]) => [name, String(Buffer.from(bytes))]),
    ).toEqual([
      ["a.mcap", "1"],
      ["2 a.mcap", "2"],
      ["3 a.mcap", "3"],
    ]);
  });

  it("keeps only the latest share", async () => {
    await share([part("files", "1", "old.mcap")]);
    const location = await share([part("files", "2", "new.mcap")]);
    expect(shares.size).toBe(1);
    expect([...filesAt(location)!.keys()]).toEqual(["new.mcap"]);
  });

  it("stores a share while an earlier one is still arriving", async () => {
    let finishFirst = () => {};
    const arrived = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    // The first one fails in the end, which must not touch the second
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = share([part("files", "1", "big.mcap")], { arrived, end: "" });
    const second = await share([part("files", "2", "small.mcap")]);
    expect([...filesAt(second)!.keys()]).toEqual(["small.mcap"]);
    finishFirst();
    expect(filesAt(await first)).toBeUndefined();
    expect([...filesAt(second)!.keys()]).toEqual(["small.mcap"]);
    error.mockClear();
  });

  it.each([
    ["before its first file", 0],
    ["between two files", 1],
  ])("keeps a share that pauses %s while a later one completes", async (_name, pauseAt) => {
    const parts = [part("files", "1", "one.mcap"), part("files", "2", "two.mcap")];
    let resume = () => {};
    const resumed = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const first = share(parts, { pauseAt, resumed });
    // Let it store what has arrived so far
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await share([part("files", "3", "small.mcap")]);
    resume();
    expect([...filesAt(await first)!.keys()]).toEqual(["one.mcap", "two.mcap"]);
    expect([...filesAt(second)!.keys()]).toEqual(["small.mcap"]);

    // Neither is still arriving, so the next share replaces both
    await share([part("files", "4", "next.mcap")]);
    expect(shares.size).toBe(1);
  });

  it("keeps the share before a form without files", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const before = await share([part("files", "1", "before.mcap")]);
    expect(await share([])).toBe(`${SCOPE}?open=shared`);
    expect(await share([part("title", "text")])).toBe(`${SCOPE}?open=shared`);
    expect(shares.size).toBe(1);
    expect([...filesAt(before)!.keys()]).toEqual(["before.mcap"]);
    error.mockClear();
  });

  it("keeps nothing of a share that failed, but the one before it", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const before = await share([part("files", "1", "before.mcap")]);
    isDiskFull = true;
    expect(await share([part("files", "a", "a.mcap")])).toBe(`${SCOPE}?open=shared`);

    isDiskFull = false;
    expect(await share([part("files", "a", "a.mcap")], { end: "" })).toBe(`${SCOPE}?open=shared`);
    expect(shares.size).toBe(1);
    expect([...filesAt(before)!.keys()]).toEqual(["before.mcap"]);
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
