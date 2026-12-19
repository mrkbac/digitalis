// SPDX-License-Identifier: MPL-2.0

import { moveLiveRecordingsToFolder } from "./liveRecordings";

/** Magic, then an (empty) chunk record header: what isEmptyMcap needs to see data. */
const WITH_CHUNK = new Uint8Array([
  0x89, 0x4d, 0x43, 0x41, 0x50, 0x30, 0x0d, 0x0a, 0x06, 0, 0, 0, 0, 0, 0, 0, 0,
]);

/** A file whose stream fails, e.g. read while storage is evicted. */
const BROKEN = "broken";

function file(bytes: Uint8Array | typeof BROKEN) {
  const data = bytes === BROKEN ? WITH_CHUNK : bytes;
  return {
    size: data.byteLength,
    lastModified: 0,
    arrayBuffer: async () => data.slice().buffer,
    stream: () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          if (bytes === BROKEN) {
            controller.error(new Error("read failed"));
          } else {
            controller.enqueue(data);
            controller.close();
          }
        },
      }),
  };
}

/** A directory of files; writes land only when the writable closes, like the real swap file. */
function fakeDirectory(initial: Record<string, Uint8Array | typeof BROKEN>, dirs: string[] = []) {
  const files = new Map(Object.entries(initial));
  const handle = (name: string) => ({
    kind: "file" as const,
    getFile: async () => file(files.get(name)!),
    createWritable: async () => {
      const chunks: Uint8Array[] = [];
      return new WritableStream<Uint8Array>({
        write(chunk) {
          chunks.push(chunk);
        },
        close() {
          files.set(name, new Uint8Array(chunks.flatMap((chunk) => [...chunk])));
        },
      });
    },
  });
  const directory = {
    async *entries() {
      for (const name of [...files.keys()]) {
        yield [name, handle(name)] as const;
      }
    },
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      if (dirs.includes(name)) {
        throw new DOMException("a directory", "TypeMismatchError");
      }
      if (!files.has(name)) {
        if (options?.create !== true) {
          throw new DOMException("missing", "NotFoundError");
        }
        files.set(name, new Uint8Array());
      }
      return handle(name);
    },
    removeEntry: async (name: string) => {
      files.delete(name);
      if (dirs.includes(name)) {
        dirs.splice(dirs.indexOf(name), 1);
      }
    },
    queryPermission: async () => "granted",
    isSameEntry: async (other: unknown) => other === directory,
  };
  return { files, directory };
}

let browser: ReturnType<typeof fakeDirectory>;
let folder: ReturnType<typeof fakeDirectory>;

/** The picked folder as stored; a test may replace it mid-move. */
let stored: unknown;

vi.mock("@digitalis/suite-base/util/idbKeyValueStore", () => ({
  createKeyValueStore: () => ({ get: async () => stored }),
}));

const A = "live-2026-01-01T00-00-00.mcap";
const B = "live-2026-01-02T00-00-00.mcap";

describe("moveLiveRecordingsToFolder", () => {
  beforeEach(() => {
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: { getDirectory: async () => ({ getDirectoryHandle: async () => browser.directory }) },
    });
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        query: async () => ({ held: [] }),
        request: async (
          name: string,
          _options: unknown,
          callback: (lock: { name: string }) => Promise<unknown>,
        ) => await callback({ name }),
      },
    });
  });

  it("moves complete copies and removes the browser ones", async () => {
    browser = fakeDirectory({ [A]: WITH_CHUNK });
    folder = fakeDirectory({});
    stored = folder.directory;
    await moveLiveRecordingsToFolder();
    expect([...browser.files.keys()]).toEqual([]);
    expect(folder.files.get(A)).toEqual(WITH_CHUNK);
  });

  it("keeps a copy from an earlier move when a retry fails, and says what stayed behind", async () => {
    browser = fakeDirectory({ [A]: BROKEN });
    folder = fakeDirectory({ [A]: WITH_CHUNK });
    stored = folder.directory;
    await expect(moveLiveRecordingsToFolder()).rejects.toThrow("1 recording(s)");
    expect(folder.files.get(A)).toEqual(WITH_CHUNK);
    expect(browser.files.has(A)).toBe(true);
  });

  it("removes its own partial copy, and moves the rest", async () => {
    browser = fakeDirectory({ [A]: BROKEN, [B]: WITH_CHUNK });
    folder = fakeDirectory({});
    stored = folder.directory;
    await expect(moveLiveRecordingsToFolder()).rejects.toThrow("1 recording(s)");
    expect([...folder.files.keys()]).toEqual([B]);
    expect([...browser.files.keys()]).toEqual([A]);
  });

  it("keeps an entry of that name it didn't create, e.g. a directory", async () => {
    browser = fakeDirectory({ [A]: WITH_CHUNK });
    const dirs = [A];
    folder = fakeDirectory({}, dirs);
    stored = folder.directory;
    await expect(moveLiveRecordingsToFolder()).rejects.toThrow("1 recording(s)");
    expect(dirs).toEqual([A]);
    expect(browser.files.has(A)).toBe(true);
  });

  it("starts no more copies once the folder was replaced", async () => {
    browser = fakeDirectory({ [A]: WITH_CHUNK, [B]: WITH_CHUNK });
    folder = fakeDirectory({});
    stored = folder.directory;
    const firstCopy = folder.directory.getFileHandle.bind(folder.directory);
    folder.directory.getFileHandle = async (name, options) => {
      stored = fakeDirectory({}).directory; // picked elsewhere while A is copied
      return await firstCopy(name, options);
    };
    await moveLiveRecordingsToFolder();
    expect([...folder.files.keys()]).toEqual([A]);
    expect([...browser.files.keys()]).toEqual([B]);
  });
});
