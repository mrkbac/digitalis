/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";
import { PropsWithChildren, ReactElement } from "react";

import {
  IDataSourceFactory,
  PlayerSelection,
  usePlayerSelection,
} from "@digitalis/suite-base/context/PlayerSelectionContext";
import type { RecentRecord } from "@digitalis/suite-base/hooks/useIndexedDbRecents";
import { Player } from "@digitalis/suite-base/players/types";
import { showToast } from "@digitalis/suite-base/ui/toast";
import { useSourcePick } from "@digitalis/suite-base/util/sourcePick";

import PlayerManager from "./PlayerManager";

const storedRecents = vi.hoisted(() => ({
  recents: [] as RecentRecord[],
  recentsLoaded: false,
}));

vi.mock("@digitalis/suite-base/ui/toast", () => ({ showToast: vi.fn(), closeToast: vi.fn() }));
vi.mock("@digitalis/suite-base/context/CurrentLayoutContext", () => ({
  useCurrentLayoutSelector: () => undefined,
  useCurrentLayoutActions: () => ({ setSelectedLayoutId: vi.fn() }),
}));
vi.mock("@digitalis/suite-base/context/LayoutManagerContext", () => ({
  useLayoutManager: () => ({}),
}));
vi.mock("@digitalis/suite-base/context/UserScriptStateContext", () => ({
  useUserScriptState: () => ({}),
}));
vi.mock("@digitalis/suite-base/hooks/useIndexedDbRecents", () => ({
  default: () => ({
    recents: storedRecents.recents,
    recentsLoaded: storedRecents.recentsLoaded,
    addRecent: vi.fn(),
    removeRecent: vi.fn(),
    togglePinRecent: vi.fn(),
    clearRecents: vi.fn(),
  }),
}));
vi.mock("./useTrustedUserScripts", () => ({
  useTrustedUserScripts: () => ({ scripts: {}, prompt: undefined }),
}));
vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  MessagePipelineProvider: ({ children }: PropsWithChildren) => <>{children}</>,
}));
vi.mock("@digitalis/suite-base/components/Compare/CompareContext", () => ({
  CompareProvider: ({ children }: PropsWithChildren) => <>{children}</>,
}));

const linkedRecording = vi.hoisted(() => ({
  handle: undefined as FileSystemFileHandle | undefined,
}));
vi.mock("@digitalis/suite-base/components/Catalog/indexFolder", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findLocalRecording: async () => linkedRecording.handle,
}));

function source(id: string, initialize: IDataSourceFactory["initialize"]): IDataSourceFactory {
  return { id, type: "file", displayName: id, initialize, supportsMultiFile: true };
}

describe("PlayerManager", () => {
  it("opens a link's local recording as a file, so a reload reopens it", async () => {
    const file = new File(["a"], "r.mcap");
    linkedRecording.handle = {
      name: "r.mcap",
      queryPermission: async () => "granted",
      getFile: async () => file,
    } as unknown as FileSystemFileHandle;
    const ok = source("ok", () => undefined);
    let selection: PlayerSelection | undefined;
    function Probe() {
      selection = usePlayerSelection();
      return <></>;
    }
    try {
      render(
        <PlayerManager playerSources={[ok]}>
          <Probe />
        </PlayerManager>,
      );
      await act(async () => {
        void selection!.selectSource("ok", { type: "connection", params: { name: "r.mcap" } });
      });
      expect(selection!.selectedRecordings).toEqual([file]);
      // Remembered with its handle, as a picked file is
      expect(sessionStorage.getItem("lichtblick.lastFileSource")).toContain('"title":"r.mcap"');

      linkedRecording.handle = undefined;
      await act(async () => {
        void selection!.selectSource("ok", { type: "connection", params: { name: "gone.mcap" } });
      });
      expect(showToast).toHaveBeenLastCalledWith(
        expect.stringContaining("gone.mcap isn't a live session"),
        { variant: "error" },
      );
      expect(selection!.selectedRecordings).toEqual([file]);
    } finally {
      sessionStorage.clear();
    }
  });

  it("keeps the current selection when a new source fails to initialize", async () => {
    const ok = source("ok", () => undefined);
    const failing = source("failing", () => {
      throw new Error("can't open");
    });
    let selection: PlayerSelection | undefined;
    function Probe() {
      selection = usePlayerSelection();
      return <></>;
    }
    render(
      <PlayerManager playerSources={[ok, failing]}>
        <Probe />
      </PlayerManager>,
    );

    const files = [new File(["a"], "a.bag"), new File(["b"], "b.bag")];
    await act(async () => {
      void selection!.selectSource("ok", { type: "file", files });
    });
    expect(selection!.selectedSource).toBe(ok);
    expect(selection!.selectedRecordings).toBe(files);

    await act(async () => {
      void selection!.selectSource("failing", { type: "connection", params: { url: "x" } });
    });
    expect(selection!.selectedSource).toBe(ok);
    expect(selection!.selectedRecordings).toBe(files);
  });

  it("restores the last file as itself, not into a pending comparison pick", async () => {
    const file = new File(["a"], "r.bag");
    const handle = {
      name: "r.bag",
      queryPermission: async () => "granted",
      getFile: async () => file,
    } as unknown as FileSystemFileHandle;
    storedRecents.recents = [
      { id: "r1", type: "file", sourceId: "ok", title: "r.bag", handles: [handle] },
    ];
    storedRecents.recentsLoaded = true;
    sessionStorage.setItem(
      "lichtblick.lastFileSource",
      '{"sourceId":"ok","title":"r.bag","recentId":"r1"}',
    );
    const deliver = vi.fn();
    useSourcePick.setState({ pick: { label: "recording B", deliver } });
    const ok = source("ok", () => undefined);
    let selection: PlayerSelection | undefined;
    function Probe() {
      selection = usePlayerSelection();
      return <></>;
    }
    try {
      render(
        <PlayerManager playerSources={[ok]}>
          <Probe />
        </PlayerManager>,
      );
      await act(async () => {});

      expect(deliver).not.toHaveBeenCalled();
      expect(useSourcePick.getState().pick).toBeDefined();
      expect(selection!.selectedSource).toBe(ok);
      expect(selection!.selectedRecordings).toEqual([file]);
    } finally {
      useSourcePick.setState({ pick: undefined });
      storedRecents.recents = [];
      storedRecents.recentsLoaded = false;
      sessionStorage.clear();
    }
  });

  it("opens files at the asked time without their hidden topics", async () => {
    const seekPlayback = vi.fn();
    const setSubscriptions = vi.fn();
    const initialize = vi.fn(
      () => ({ close: vi.fn(), seekPlayback, setSubscriptions }) as unknown as Player,
    );
    let selection: PlayerSelection | undefined;
    function Probe() {
      selection = usePlayerSelection();
      return <></>;
    }
    render(
      <PlayerManager playerSources={[source("ok", initialize)]}>
        <Probe />
      </PlayerManager>,
    );
    try {
      await act(async () => {
        void selection!.selectSource("ok", {
          type: "file",
          files: [new File(["a"], "a.mcap"), new File(["b"], "b.mcap")],
          hiddenTopics: [["/tf_static"], []],
          startTime: { sec: 12, nsec: 0 },
        });
      });
      expect(initialize).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ hiddenTopics: [["/tf_static"], []] }),
      );
      expect(seekPlayback).toHaveBeenCalledExactlyOnceWith({ sec: 12, nsec: 0 });
    } finally {
      sessionStorage.clear();
    }
  });

  it("remembers a file without a handle for the user to pick, and doesn't reopen it", async () => {
    const ok = source("ok", () => undefined);
    let selection: PlayerSelection | undefined;
    function Probe() {
      selection = usePlayerSelection();
      return <></>;
    }
    const app = (
      <PlayerManager playerSources={[ok]}>
        <Probe />
      </PlayerManager>
    );
    try {
      const { unmount } = render(app);
      await act(async () => {
        void selection!.selectSource("ok", { type: "file", files: [new File(["a"], "a.mcap")] });
      });
      expect(JSON.parse(sessionStorage.getItem("lichtblick.lastFileSource")!)).toEqual({
        sourceId: "ok",
        pickTitle: "a.mcap",
      });

      // An earlier recent of the same name may be another file
      unmount();
      storedRecents.recents = [
        { id: "r1", type: "file", sourceId: "ok", title: "a.mcap", handles: [] },
      ];
      storedRecents.recentsLoaded = true;
      render(app);
      await act(async () => {});
      expect(selection!.selectedSource).toBeUndefined();

      act(() => {
        selection!.closeSource();
      });
      expect(sessionStorage.getItem("lichtblick.lastFileSource")).toBeNull();
    } finally {
      storedRecents.recents = [];
      storedRecents.recentsLoaded = false;
      sessionStorage.clear();
    }
  });

  it("reopens the last file by title when another tab stored it under another id", async () => {
    const file = new File(["a"], "r.bag");
    const handle = {
      name: "r.bag",
      queryPermission: async () => "granted",
      getFile: async () => file,
    } as unknown as FileSystemFileHandle;
    storedRecents.recents = [
      { id: "from-other-tab", type: "file", sourceId: "ok", title: "r.bag", handles: [handle] },
    ];
    storedRecents.recentsLoaded = true;
    sessionStorage.setItem(
      "lichtblick.lastFileSource",
      '{"sourceId":"ok","title":"r.bag","recentId":"this-tab"}',
    );
    const ok = source("ok", () => undefined);
    let selection: PlayerSelection | undefined;
    function Probe() {
      selection = usePlayerSelection();
      return <></>;
    }
    try {
      render(
        <PlayerManager playerSources={[ok]}>
          <Probe />
        </PlayerManager>,
      );
      await act(async () => {});
      expect(selection!.selectedSource).toBe(ok);
      expect(selection!.selectedRecordings).toEqual([file]);
    } finally {
      storedRecents.recents = [];
      storedRecents.recentsLoaded = false;
      sessionStorage.clear();
    }
  });

  it("reopens the last file with a source that appeared after the restore prompt", async () => {
    // Given - the last file was read by a data loader, which loads with the extensions later
    const handle = {
      name: "r.custom",
      queryPermission: async () => "prompt",
      requestPermission: async () => "granted",
      getFile: async () => new File(["a"], "r.custom"),
    } as unknown as FileSystemFileHandle;
    storedRecents.recents = [
      { id: "r1", type: "file", sourceId: "loader", title: "r.custom", handles: [handle] },
    ];
    storedRecents.recentsLoaded = true;
    sessionStorage.setItem(
      "lichtblick.lastFileSource",
      '{"sourceId":"loader","title":"r.custom","recentId":"r1"}',
    );
    const ok = source("ok", () => undefined);
    const loader = source("loader", () => undefined);
    let selection: PlayerSelection | undefined;
    function Probe() {
      selection = usePlayerSelection();
      return <></>;
    }
    try {
      const { rerender } = render(
        <PlayerManager playerSources={[ok]}>
          <Probe />
        </PlayerManager>,
      );
      await act(async () => {});
      const [, options] = vi.mocked(showToast).mock.lastCall as unknown as [
        string,
        { action: (key: string) => ReactElement },
      ];

      // When - the extensions load, then the user clicks Reopen
      rerender(
        <PlayerManager playerSources={[ok, loader]}>
          <Probe />
        </PlayerManager>,
      );
      render(options.action("reopen"));
      await act(async () => {
        fireEvent.click(screen.getByText("Reopen"));
      });

      // Then
      expect(selection!.selectedSource).toBe(loader);
    } finally {
      vi.mocked(showToast).mockClear();
      storedRecents.recents = [];
      storedRecents.recentsLoaded = false;
      sessionStorage.clear();
    }
  });

  // Lets a selection that is awaiting something run to its end
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  function renderManager(sources: IDataSourceFactory[]): () => PlayerSelection {
    let selection: PlayerSelection | undefined;
    function Probe() {
      selection = usePlayerSelection();
      return <></>;
    }
    render(
      <PlayerManager playerSources={sources}>
        <Probe />
      </PlayerManager>,
    );
    return () => selection!;
  }

  it("drops a player whose import finished after a newer selection", async () => {
    // Given - a source whose initialize is still loading its player's code
    const loading = Promise.withResolvers<Player | undefined>();
    const close = vi.fn();
    const late = { close } as unknown as Player;
    const slow = source("slow", async () => await loading.promise);
    const fast = source("fast", () => undefined);
    const selection = renderManager([slow, fast]);
    const files = [new File(["a"], "a.bag"), new File(["b"], "b.bag")];

    // When - another source is picked meanwhile, then the slow import finishes
    await act(async () => {
      void selection().selectSource("slow", { type: "file", files });
      await settle();
    });
    await act(async () => {
      void selection().selectSource("fast", { type: "file", files });
      await settle();
    });
    await act(async () => {
      loading.resolve(late);
      await settle();
    });

    // Then - the newer selection stays and the late player is closed, never used
    expect(selection().selectedSource).toBe(fast);
    expect(close).toHaveBeenCalled();
  });

  it("resolves false only for the latest selection that opened nothing", async () => {
    // Given - a slow source still loading, and one that opens no player
    const loading = Promise.withResolvers<Player | undefined>();
    const slow = source("slow", async () => await loading.promise);
    const empty = source("empty", () => undefined);
    const selection = renderManager([slow, empty]);
    const files = [new File(["a"], "a.bag")];

    // When - the slow selection is superseded by one that fails
    let slowResult: Promise<boolean> | undefined;
    let emptyResult: Promise<boolean> | undefined;
    await act(async () => {
      slowResult = selection().selectSource("slow", { type: "file", files });
      await settle();
    });
    await act(async () => {
      emptyResult = selection().selectSource("empty", { type: "file", files });
      await settle();
    });
    await act(async () => {
      loading.resolve({ close: vi.fn() } as unknown as Player);
      await settle();
    });

    // Then - only the failed, still-latest selection reports a failure
    await expect(emptyResult).resolves.toBe(false);
    await expect(slowResult).resolves.toBe(true);
  });

  it("closes a player whose import finished after the source was closed", async () => {
    // Given
    const loading = Promise.withResolvers<Player | undefined>();
    const close = vi.fn();
    const late = { close } as unknown as Player;
    const slow = source("slow", async () => await loading.promise);
    const selection = renderManager([slow]);

    // When
    await act(async () => {
      void selection().selectSource("slow", {
        type: "file",
        files: [new File(["a"], "a.bag"), new File(["b"], "b.bag")],
      });
      await settle();
    });
    act(() => {
      selection().closeSource();
    });
    await act(async () => {
      loading.resolve(late);
      await settle();
    });

    // Then
    expect(selection().selectedSource).toBeUndefined();
    expect(close).toHaveBeenCalled();
  });

  it("starts loading a source's player when it is picked and file sources' players once idle", async () => {
    // Given
    const filePrefetch = vi.fn().mockResolvedValue(undefined);
    const connectionPrefetch = vi.fn().mockResolvedValue(undefined);
    const file = { ...source("file", () => undefined), prefetch: filePrefetch };
    const connection: IDataSourceFactory = {
      ...source("connection", () => undefined),
      type: "connection",
      prefetch: connectionPrefetch,
    };
    vi.useFakeTimers();
    try {
      const selection = renderManager([file, connection]);

      // When - the app goes idle after starting
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      // Then - file sources prefetch, connection sources wait until picked
      expect(filePrefetch).toHaveBeenCalledTimes(1);
      expect(connectionPrefetch).not.toHaveBeenCalled();

      vi.useRealTimers();
      await act(async () => {
        void selection().selectSource("connection", { type: "connection", params: { url: "x" } });
        await settle();
      });
      expect(connectionPrefetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("warms up connection sources among the latest recents once recents load", async () => {
    const recentPrefetch = vi.fn().mockResolvedValue(undefined);
    const otherPrefetch = vi.fn().mockResolvedValue(undefined);
    const connection = (id: string, prefetch: () => Promise<unknown>): IDataSourceFactory => ({
      ...source(id, () => undefined),
      type: "connection",
      prefetch,
    });
    storedRecents.recents = [
      { id: "r1", type: "connection", sourceId: "recent", title: "ws://localhost:8765" },
    ];
    storedRecents.recentsLoaded = true;
    try {
      renderManager([connection("recent", recentPrefetch), connection("other", otherPrefetch)]);
      await act(settle);
      expect(recentPrefetch).toHaveBeenCalledTimes(1);
      expect(otherPrefetch).not.toHaveBeenCalled();
    } finally {
      storedRecents.recents = [];
      storedRecents.recentsLoaded = false;
    }
  });
});
