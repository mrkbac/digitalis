// SPDX-License-Identifier: MPL-2.0

import "fake-indexeddb/auto";
import {
  STORAGE_UNAVAILABLE_ERROR,
  browserDirectory,
  chooseRecordingFolder,
  MAX_CLIPS,
  evictClips,
  evictLiveRecordings,
  forgetRecordingFolder,
  listLiveRecordings,
  liveMachine,
  liveRecordingLockName,
  liveRecordingName,
  liveSourceUrl,
  parseLiveRecordingName,
} from "./liveRecordings";

/** Magic, then an (empty) chunk record header: what isEmptyMcap needs to see data. */
const WITH_CHUNK_BYTES = new Uint8Array([
  0x89, 0x4d, 0x43, 0x41, 0x50, 0x30, 0x0d, 0x0a, 0x06, 0, 0, 0, 0, 0, 0, 0, 0,
]);
const WITH_CHUNK = WITH_CHUNK_BYTES.buffer;

/** An in-memory directory of files with the given sizes. */
function fakeDirectory(sizes: Record<string, number>) {
  const files = new Map(Object.entries(sizes));
  const directory = {
    async *entries() {
      for (const [name, size] of [...files]) {
        yield [
          name,
          {
            kind: "file",
            getFile: async () => {
              if (!files.has(name)) {
                throw new DOMException("missing", "NotFoundError");
              }
              return { size, lastModified: 0, arrayBuffer: async () => WITH_CHUNK };
            },
          },
        ] as const;
      }
    },
    removeEntry: async (name: string) => {
      if (!files.delete(name)) {
        throw new DOMException("missing", "NotFoundError");
      }
    },
  };
  return { files, directory };
}

describe("browserDirectory", () => {
  it("names the error when the window can't use browser storage", async () => {
    vi.stubGlobal("navigator", {
      storage: {
        getDirectory: async () => {
          throw new DOMException("unknown transient reason", "UnknownError");
        },
      },
    });
    try {
      await expect(browserDirectory()).rejects.toMatchObject({
        name: STORAGE_UNAVAILABLE_ERROR,
        message: expect.stringContaining("UnknownError: unknown transient reason"),
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("evictLiveRecordings", () => {
  let held: string[];
  /** Having its missing summary added: locked, but not being recorded. */
  let finishing: string[];
  /** Locked by someone else (e.g. a move) between listing and deleting. */
  let busy: string[];
  /** Was being finished when its lock was asked for, and no longer a moment later. */
  let justFinished: string[];
  /** Removed by someone else (e.g. moved) once its lock is taken, before it's deleted. */
  let vanish: string[];
  let files: Map<string, number>;

  beforeEach(() => {
    held = [];
    finishing = [];
    busy = [];
    justFinished = [];
    vanish = [];
    const taken = new Set<string>();
    const fake = fakeDirectory({
      "live-2026-01-01T00-00-00.mcap": 400,
      "live-2026-01-02T00-00-00.mcap": 300,
      "live-2026-01-03T00-00-00.mcap": 200,
      "notes.txt": 10_000,
    });
    files = fake.files;
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {
        getDirectory: async () => ({ getDirectoryHandle: async () => fake.directory }),
      },
    });
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        query: async () => ({
          held: [
            ...[...held, ...taken].map((name) => ({ name, mode: "exclusive" })),
            ...finishing.map((name) => ({ name, mode: "shared" })),
          ],
        }),
        request: async (
          name: string,
          ...args:
            | [(lock: { name: string } | null) => Promise<unknown>]
            | [unknown, (lock: { name: string } | null) => Promise<unknown>]
        ) => {
          const callback = args.length === 1 ? args[0] : args[1];
          // gone once its own lock is asked for: after listing, before removal
          for (const gone of vanish) {
            if (name === liveRecordingLockName(gone)) {
              files.delete(gone);
            }
          }
          if (busy.includes(name)) {
            taken.add(name);
          }
          const locked = [...held, ...busy, ...finishing, ...justFinished];
          return await callback(locked.includes(name) ? null : { name });
        },
      },
    });
  });

  it("deletes the oldest recordings until they fit, ignoring other files", async () => {
    await evictLiveRecordings(600);
    expect([...files.keys()]).toEqual([
      "live-2026-01-02T00-00-00.mcap",
      "live-2026-01-03T00-00-00.mcap",
      "notes.txt",
    ]);
  });

  it("leaves clips of alerts, which count towards the budget, to their own limits", async () => {
    files.set("clip-2026-01-01T00-00-00-000-ab12-Low.mcap", 100);
    // 400 + 300 + 200 + 100: the clip is the oldest, but a recording goes
    expect((await evictLiveRecordings(600)).deleted).toEqual(["live-2026-01-01T00-00-00.mcap"]);
    // in the list they are sorted in by time
    files.set("clip-2026-01-02T12-00-00-000-ab12-Low.mcap", 100);
    expect((await listLiveRecordings()).map(({ name }) => name.slice(0, 15))).toEqual([
      "live-2026-01-03",
      "clip-2026-01-02",
      "live-2026-01-02",
      "clip-2026-01-01",
    ]);
    // a quarter of 400 fits one of them
    expect(await evictClips(400)).toEqual(["clip-2026-01-01T00-00-00-000-ab12-Low.mcap"]);
    // the newest stays even if it is too large
    expect(await evictClips(4)).toEqual([]);
  });

  it("brings clips back to their share after the budget was lowered, before recordings go", async () => {
    files.set("clip-2026-01-01T00-00-00-000-ab12-Low.mcap", 500);
    files.set("clip-2026-01-04T00-00-00-000-ab12-Low.mcap", 100);
    // 900 of recordings and 100 of clips fit 1000
    expect((await evictLiveRecordings(1000)).deleted).toEqual([]);
    expect(files.has("clip-2026-01-01T00-00-00-000-ab12-Low.mcap")).toBe(false);
  });

  it("keeps the newest clip while an older one is being written", async () => {
    const older = "clip-2026-01-01T00-00-00-000-ab12-Low.mcap";
    files.set(older, 1);
    files.set("clip-2026-01-04T00-00-00-000-ab12-Low.mcap", 30);
    held = [liveRecordingLockName(older)];
    expect(await evictClips(100)).toEqual([]);
  });

  it("counts a clip that is already gone as freed, so no recording goes for it", async () => {
    for (const [day, size] of [
      ["01", 200],
      ["02", 200],
      ["04", 100],
    ] as const) {
      files.set(`clip-2026-01-${day}T00-00-00-000-ab12-Low.mcap`, size);
    }
    vanish = ["clip-2026-01-01T00-00-00-000-ab12-Low.mcap"];
    // a quarter of 1000 leaves the newest clip, and the 900 of recordings fit beside it
    expect((await evictLiveRecordings(1000)).deleted).toEqual([]);
    expect(files.has("live-2026-01-01T00-00-00.mcap")).toBe(true);
  });

  it("deletes the oldest clips past their number", async () => {
    for (let i = 0; i < MAX_CLIPS + 2; i++) {
      const second = String(i).padStart(2, "0");
      files.set(`clip-2026-01-01T00-00-${second}-000-ab12-Low.mcap`, 1);
    }
    expect(await evictClips(1e9)).toEqual([
      "clip-2026-01-01T00-00-00-000-ab12-Low.mcap",
      "clip-2026-01-01T00-00-01-000-ab12-Low.mcap",
    ]);
    expect(files.has("live-2026-01-01T00-00-00.mcap")).toBe(true);
  });

  it("deletes the next oldest when one can't be locked", async () => {
    busy = [liveRecordingLockName("live-2026-01-01T00-00-00.mcap")];
    expect((await evictLiveRecordings(600)).deleted).toEqual(["live-2026-01-02T00-00-00.mcap"]);
  });

  it("waits for a recording that is being finished instead of deleting a newer one", async () => {
    finishing = [liveRecordingLockName("live-2026-01-01T00-00-00.mcap")];
    expect((await evictLiveRecordings(600)).deleted).toEqual([]);
    expect(files.size).toBe(4);
    // It isn't being recorded: it lists like any other
    expect((await listLiveRecordings()).map(({ active }) => active)).toEqual([false, false, false]);
  });

  it("doesn't delete a newer one either when finishing ends at that moment", async () => {
    justFinished = [liveRecordingLockName("live-2026-01-01T00-00-00.mcap")];
    expect((await evictLiveRecordings(600)).deleted).toEqual([]);
  });

  it("reserves at most one budget for the file being written", async () => {
    // budget 600, active 5000 → cap 0 without a folder: everything finished goes, nothing more
    expect((await evictLiveRecordings(600, 5000)).deleted).toHaveLength(3);
  });

  it("counts a recording that is already gone as freed, without reporting it deleted", async () => {
    // moved to the folder after it was listed
    vanish = ["live-2026-01-01T00-00-00.mcap"];
    // cap 600: the 400 already left, so the remaining 500 fit
    expect((await evictLiveRecordings(600)).deleted).toEqual([]);
    expect(files.size).toBe(3);
  });

  it("never deletes a recording that is being written", async () => {
    held = [liveRecordingLockName("live-2026-01-01T00-00-00.mcap")];
    await evictLiveRecordings(100);
    expect([...files.keys()]).toEqual(["live-2026-01-01T00-00-00.mcap", "notes.txt"]);
  });

  it("asks for the locks once, however many recordings there are", async () => {
    const query = vi.spyOn(navigator.locks, "query");
    expect(await listLiveRecordings()).toHaveLength(3);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("keeps a recording that starts while the files are listed", async () => {
    const name = "live-2026-01-04T00-00-00.mcap";
    const removeEntry = vi.fn(async () => {});
    // Only the magic and an empty header so far
    const header = new Uint8Array([...WITH_CHUNK_BYTES.slice(0, 8), 1, 8, ...Array(15).fill(0)]);
    vi.spyOn(navigator.storage, "getDirectory").mockResolvedValue({
      getDirectoryHandle: async () => ({
        async *entries() {
          held = [liveRecordingLockName(name)];
          yield [name, { kind: "file", getFile: async () => new File([header], name) }];
        },
        removeEntry,
      }),
    } as unknown as FileSystemDirectoryHandle);
    expect(await listLiveRecordings()).toMatchObject([{ name, active: true }]);
    expect(removeEntry).not.toHaveBeenCalled();
    // Once its recorder is gone, it is an empty recording
    vi.spyOn(navigator.locks, "query").mockResolvedValue({ held: [], pending: [] });
    expect(await listLiveRecordings()).toEqual([]);
    expect(removeEntry).toHaveBeenCalledWith(name);
  });

  it("lists the others when one is moved away meanwhile", async () => {
    vi.spyOn(navigator.locks, "query").mockImplementation(async () => {
      files.delete("live-2026-01-01T00-00-00.mcap");
      return { held: [], pending: [] };
    });
    expect((await listLiveRecordings()).map(({ name }) => name)).toEqual([
      "live-2026-01-03T00-00-00.mcap",
      "live-2026-01-02T00-00-00.mcap",
    ]);
  });

  describe("while a folder is picked", () => {
    beforeEach(async () => {
      vi.stubGlobal("window", {
        showDirectoryPicker: async () => ({ name: "recordings" }),
      });
      await chooseRecordingFolder();
    });
    afterEach(async () => {
      await forgetRecordingFolder();
      vi.unstubAllGlobals();
    });

    it("keeps recordings waiting for the folder up to the cap", async () => {
      // 900 bytes fit 4 × 300
      expect(await evictLiveRecordings(300)).toEqual({ deleted: [], held: true });
      expect(files.size).toBe(4);
    });

    it("still deletes the oldest past the cap, so recording can go on", async () => {
      // cap 4 × 100 = 400
      expect(await evictLiveRecordings(100)).toEqual({
        deleted: ["live-2026-01-01T00-00-00.mcap", "live-2026-01-02T00-00-00.mcap"],
        held: true,
      });
    });

    it("doesn't reserve the file being written again from the quota headroom", async () => {
      // 900 finished + 100 active = usage 1000 of 1300: finished may take 900 + 300 − 300 = 900
      // (under 4 × 300 − 100); subtracting the 100 again would leave 800 and delete the oldest
      Object.assign(navigator.storage, { estimate: async () => ({ quota: 1300, usage: 1000 }) });
      expect((await evictLiveRecordings(300, 100)).deleted).toEqual([]);
    });

    it("keeps one budget of the browser's quota free for recording", async () => {
      // 900 recorded, 100 left of the quota: they may take 900 + 100 − 300 = 700, not 4 × 300
      Object.assign(navigator.storage, { estimate: async () => ({ quota: 1200, usage: 1100 }) });
      expect((await evictLiveRecordings(300)).deleted).toEqual(["live-2026-01-01T00-00-00.mcap"]);
    });

    it("never deletes sooner than without a folder, however full the quota", async () => {
      Object.assign(navigator.storage, { estimate: async () => ({ quota: 1000, usage: 1000 }) });
      // plain budget 600 still applies: only the oldest goes
      expect((await evictLiveRecordings(600)).deleted).toEqual(["live-2026-01-01T00-00-00.mcap"]);
    });

    it("keeps held recordings when the file being written is larger than the budget", async () => {
      // cap 4 × 300 − min(5000, 300) = 900: everything fits
      expect((await evictLiveRecordings(300, 5000)).deleted).toEqual([]);
    });

    it("reserves the file being written once, after the multiplier", async () => {
      // cap 4 × 250 − 200 = 800: only the oldest goes ((250 − 200) × 4 = 200 would take two)
      expect((await evictLiveRecordings(250, 200)).deleted).toEqual([
        "live-2026-01-01T00-00-00.mcap",
      ]);
    });
  });
});

describe("liveRecordingName", () => {
  const start = new Date("2026-11-07T10:30:00.123Z");

  it("sorts by start time and is a valid file name", () => {
    expect(liveRecordingName(start, undefined, "ab12")).toBe(
      "live-2026-11-07T10-30-00-123-ab12.mcap",
    );
  });

  it("names the machine and reads it back", () => {
    const name = liveRecordingName(start, liveMachine("ws://robot.local:8765/x"), "ab12");
    expect(name).toBe("live-2026-11-07T10-30-00-123-ab12@robot.local_8765.mcap");
    expect(parseLiveRecordingName(name)).toEqual({ start, machine: "robot.local:8765" });
  });

  it("names the clip of an alert and reads it back", () => {
    const machine = liveMachine("ws://robot.local:8765/x");
    const name = liveRecordingName(start, machine, "ab12", "Battery: zu niedrig – Übergröße/2");
    expect(name).toBe(
      "clip-2026-11-07T10-30-00-123-ab12-Battery_zu_niedrig_Übergröße_2@robot.local_8765.mcap",
    );
    expect(parseLiveRecordingName(name)).toEqual({
      start,
      machine: "robot.local:8765",
      clip: "Battery zu niedrig Übergröße 2",
    });
    expect(liveRecordingName(start, undefined, "ab12", "?!")).toBe(
      "clip-2026-11-07T10-30-00-123-ab12-Alert.mcap",
    );
  });

  it("reads names without a machine", () => {
    expect(parseLiveRecordingName("live-2026-11-07T10-30-00-123-ab12.mcap")).toEqual({
      start,
      machine: undefined,
    });
    expect(parseLiveRecordingName("other.mcap")).toEqual({});
  });
});

describe("liveSourceUrl", () => {
  it("drops user info, query and fragment, which may carry credentials", () => {
    expect(liveSourceUrl("ws://user:secret@robot.local:8765/x?token=abc#y")).toBe(
      "ws://robot.local:8765/x",
    );
    expect(liveSourceUrl("not a url")).toBe("");
    expect(liveMachine("/bridge?token=secret")).toBe("");
  });
});
