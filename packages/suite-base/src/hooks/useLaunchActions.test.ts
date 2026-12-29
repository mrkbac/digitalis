/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";
import type { Mock } from "vitest";

import {
  type RecentSource,
  usePlayerSelection,
} from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { type LaunchAction, useLaunchAction } from "@digitalis/suite-base/util/launchAction";
import { canReadHandles, offerReopen } from "@digitalis/suite-base/util/reopenFiles";

import { useLaunchActions } from "./useLaunchActions";

vi.mock("@digitalis/suite-base/context/PlayerSelectionContext", () => ({
  usePlayerSelection: vi.fn(),
}));
vi.mock("@digitalis/suite-base/context/Workspace/useWorkspaceActions", () => ({
  useWorkspaceActions: vi.fn(),
}));
vi.mock("@digitalis/suite-base/util/reopenFiles", () => ({
  canReadHandles: vi.fn(),
  offerReopen: vi.fn(),
  REOPEN_LAST_FILE_KEY: "key",
}));

const RECENTS: RecentSource[] = [
  { id: "pinned", title: "old.mcap", type: "file", lastOpened: 1, pinned: true },
  { id: "robot", title: "ws://localhost:8765", type: "connection", lastOpened: 9 },
  {
    id: "remote",
    title: "https://example.com/example.mcap",
    type: "connection",
    sourceId: "remote-file",
    lastOpened: 5,
  },
  { id: "file", title: "example.mcap", type: "file", lastOpened: 7, handles: [] },
];

describe("useLaunchActions", () => {
  const dataSource = { open: vi.fn(), close: vi.fn() };
  const openFile = { open: vi.fn(async () => {}) };
  const openConnection = vi.fn();
  const openFiles = vi.fn(async () => {});
  const selectRecent = vi.fn();
  let selectionCount = 0;
  const getSelectionCount = () => selectionCount;
  const setRecents = (recentSources: RecentSource[], { recentsLoaded = true } = {}) => {
    (usePlayerSelection as Mock).mockReturnValue({
      getSelectionCount,
      recentSources,
      recentsLoaded,
      selectRecent,
    });
  };
  const setActivation = ({ isActive }: { isActive: boolean }) => {
    vi.stubGlobal("navigator", Object.assign(navigator, { userActivation: { isActive } }));
  };
  const launch = async (action: LaunchAction) => {
    const hook = renderHook(() => {
      useLaunchActions({ openConnection, openFiles });
    });
    await act(async () => {
      useLaunchAction.setState({ action });
    });
    return hook;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useLaunchAction.setState({ action: undefined });
    (useWorkspaceActions as Mock).mockReturnValue({ dialogActions: { dataSource, openFile } });
    (canReadHandles as Mock).mockResolvedValue(true);
    setRecents(RECENTS);
    setActivation({ isActive: false });
  });

  it("goes to the address field to connect", async () => {
    await launch("connect");
    expect(openConnection).toHaveBeenCalledTimes(1);
    expect(useLaunchAction.getState().action).toBeUndefined();
  });

  it.each([true, false])("opens the file picker if the browser lets it: %s", async (isActive) => {
    setActivation({ isActive });
    await launch("file");
    expect(dataSource.open).toHaveBeenCalledWith("start");
    expect(openFile.open).toHaveBeenCalledTimes(isActive ? 1 : 0);
  });

  const share = async (names: string[], onRead = () => {}) => {
    const files = names.map((name) => new File([], name));
    const handles = files.map((file) => ({
      kind: "file",
      name: file.name,
      getFile: async () => {
        onRead();
        return file;
      },
    }));
    const getDirectoryHandle = vi.fn(async () => ({
      async *values() {
        yield* handles;
      },
    }));
    const shares = { getDirectoryHandle };
    vi.stubGlobal(
      "navigator",
      Object.assign(navigator, {
        storage: { getDirectory: async () => ({ getDirectoryHandle: async () => shares }) },
      }),
    );
    useLaunchAction.setState({ shareId: "7" });
    await launch("shared");
    expect(getDirectoryHandle).toHaveBeenCalledWith("7");
    return { files, handles };
  };

  it("opens the files shared to the app", async () => {
    const { files, handles } = await share(["example.mcap"]);
    expect(openFiles).toHaveBeenCalledWith(files, handles);
  });

  it("keeps what the user opened while the shared files were read", async () => {
    await share(["example.mcap"], () => {
      selectionCount++;
    });
    expect(openFiles).not.toHaveBeenCalled();
  });

  it.each(["extension.foxe", "layout.json"])("doesn't install a shared %s", async (name) => {
    await share(["example.mcap", name]);
    expect(openFiles).not.toHaveBeenCalled();
  });

  it("opens the recording opened last, not a live connection or a pinned older one", async () => {
    await launch("last");
    expect(selectRecent.mock.calls).toEqual([["file"]]);
  });

  it("waits for the recents, which load after the app starts", async () => {
    setRecents([], { recentsLoaded: false });
    const { rerender } = await launch("last");
    expect(selectRecent).not.toHaveBeenCalled();
    setRecents(RECENTS);
    await act(async () => {
      rerender();
    });
    expect(selectRecent.mock.calls).toEqual([["file"]]);
  });

  it("shows the Open screen once when there is no recording", async () => {
    setRecents([]);
    const { rerender } = await launch("last");
    expect(dataSource.open.mock.calls).toEqual([["start"]]);
    setRecents(RECENTS.filter((recent) => recent.id === "robot"));
    rerender();
    expect(dataSource.open).toHaveBeenCalledTimes(1);
  });

  it("offers the file when the browser has to ask for permission first", async () => {
    (canReadHandles as Mock).mockResolvedValue(false);
    await launch("last");
    expect(selectRecent).not.toHaveBeenCalled();
    expect(offerReopen).toHaveBeenCalledWith("example.mcap", expect.any(Function), "key");
  });

  it("returns to the last recording while it is open", async () => {
    setRecents(RECENTS.map((recent) => ({ ...recent, current: recent.id === "file" })));
    await launch("last");
    expect(dataSource.close).toHaveBeenCalledTimes(1);
    expect(selectRecent).not.toHaveBeenCalled();
  });
});
