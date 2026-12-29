/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  render as renderWithoutTheme,
  screen,
  fireEvent,
} from "@testing-library/react";
import { createRef } from "react";
import { useTranslation } from "react-i18next";
import type { Mock } from "vitest";

import { CatalogRecording } from "@digitalis/suite-base/components/Catalog/types";
import { useCatalogFolder } from "@digitalis/suite-base/components/Catalog/useCatalogFolder";
import { useCatalogUrl } from "@digitalis/suite-base/components/Catalog/useCatalogUrl";
import { LOCAL_STORAGE_START_HAS_FOLDER } from "@digitalis/suite-base/constants/browserStorageKeys";
import {
  IDataSourceFactory,
  RecentSource,
  usePlayerSelection,
} from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { useSourcePick } from "@digitalis/suite-base/util/sourcePick";

import Start, { type StartHandle } from "./Start";

/** The app's colors and window. */
const render = (ui: React.ReactElement) =>
  renderWithoutTheme(ui, {
    wrapper: ({ children }) => <ThemeProvider isDark>{children}</ThemeProvider>,
  });

vi.mock("react-i18next", () => ({
  useTranslation: vi.fn(),
}));

vi.mock("@digitalis/suite-base/context/PlayerSelectionContext", () => ({
  usePlayerSelection: vi.fn(),
}));

let hasPlayer = false;
vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipeline: () => hasPlayer,
}));

vi.mock("@digitalis/suite-base/context/Workspace/useWorkspaceActions", () => ({
  useWorkspaceActions: vi.fn(),
}));

vi.mock("@digitalis/suite-base/hooks/useAppTimeFormat", () => ({
  useAppTimeFormat: () => ({ timeZone: undefined }),
}));

vi.mock("@digitalis/suite-base/components/Catalog/Catalog", () => ({
  __esModule: true,
  default: ({
    query,
    onSortChange,
  }: {
    query: string;
    onSortChange?: (sort: { key: string; desc: boolean }) => void;
  }) => (
    <div data-testid="catalog">
      {query}
      <button onClick={() => onSortChange?.({ key: "name", desc: true })}>sortByNameDesc</button>
    </div>
  ),
}));

// It lists the browser's recordings, which can finish after the test
vi.mock("@digitalis/suite-base/components/LiveRecordingsList", () => ({
  LiveRecordingsList: () => <div data-testid="live-recordings" />,
}));

vi.mock("@digitalis/suite-base/components/Catalog/useCatalogUrl", () => ({
  useCatalogUrl: vi.fn(),
}));

vi.mock("@digitalis/suite-base/components/Catalog/useCatalogFolder", () => ({
  useCatalogFolder: vi.fn(),
}));

const wsSource = {
  id: "foxglove-websocket",
  type: "connection",
  displayName: "Foxglove WebSocket",
  formConfig: {
    fields: [
      { id: "url", label: "URL", defaultValue: "ws://localhost:8765" },
      { id: "other", label: "Other", defaultValue: "default" },
    ],
  },
  initialize: () => undefined,
} as unknown as IDataSourceFactory;

const rosbridgeSource = {
  id: "rosbridge-websocket",
  type: "connection",
  displayName: "Rosbridge",
  formConfig: { fields: [{ id: "url", label: "URL", defaultValue: "ws://localhost:9090" }] },
  initialize: () => undefined,
} as unknown as IDataSourceFactory;

const remoteFileSource = {
  id: "remote-file",
  type: "connection",
  displayName: "Remote file",
  formConfig: { fields: [{ id: "url", label: "URL" }] },
  initialize: () => undefined,
} as const satisfies IDataSourceFactory;

const udpSource = {
  id: "udp",
  type: "connection",
  displayName: "UDP",
  formConfig: { fields: [{ id: "port", label: "Port", defaultValue: "2369" }] },
  initialize: () => undefined,
} as unknown as IDataSourceFactory;

describe("Start Component", () => {
  const mockSelectRecent = vi.fn(async (_id: string) => {});
  const mockSelectSource = vi.fn();
  const mockRemoveRecent = vi.fn();
  const mockTogglePinRecent = vi.fn();
  const mockClearRecents = vi.fn();
  const mockOpenDialog = vi.fn();
  const mockOpenRecording = vi.fn();

  const mockRecentSources: RecentSource[] = [
    {
      id: "recent-1",
      title: "ws://localhost:8766/dir/example.mcap",
      type: "connection",
      sourceId: "foxglove-websocket",
    },
    { id: "recent-2", title: "local.bag", type: "file", pinned: true },
  ];

  const catalogRecording: CatalogRecording = {
    id: "local.bag",
    name: "local.bag",
    source: { type: "local-file", path: "local.bag" },
    start: { sec: 0, nsec: 0 },
    end: { sec: 90, nsec: 0 },
    topics: [{ name: "/camera", schema: "sensor_msgs/Image" }],
  };

  const setup = (
    recentSources: RecentSource[] = mockRecentSources,
    additionalSources: IDataSourceFactory[] = [],
  ) => {
    (useCatalogFolder as Mock).mockReturnValue({
      recordings: [catalogRecording, { ...catalogRecording, id: "drive.mcap", name: "drive.mcap" }],
      open: mockOpenRecording,
    });
    (usePlayerSelection as Mock).mockReturnValue({
      recentSources,
      availableSources: [
        ...additionalSources,
        wsSource,
        rosbridgeSource,
        udpSource,
        remoteFileSource,
        {
          ...wsSource,
          id: "custom",
          displayName: "Custom connection",
          hidden: true,
        },
      ],
      selectRecent: mockSelectRecent,
      selectSource: mockSelectSource,
      removeRecent: mockRemoveRecent,
      togglePinRecent: mockTogglePinRecent,
      clearRecents: mockClearRecents,
    });
    const ref = createRef<StartHandle>();
    return { ...render(<Start ref={ref} />), ref };
  };

  const typeUrl = (value: string) => {
    fireEvent.change(screen.getByPlaceholderText("openUrlPlaceholder"), {
      target: { value },
    });
  };

  beforeEach(() => {
    localStorage.clear();
    vi.mocked(useCatalogUrl).mockReturnValue({
      name: "Hosted catalog",
      recordings: [],
      open: vi.fn(),
      loadPreview: vi.fn(),
    });
    (useTranslation as Mock).mockReturnValue({
      t: (key: string, options?: { count?: number }) =>
        options?.count != undefined ? `${key} ${options.count}` : key,
      i18n: { language: "en" },
    });
    (useWorkspaceActions as Mock).mockReturnValue({
      dialogActions: { dataSource: { open: mockOpenDialog } },
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("leaves a phone's page to the list, except for the way back to an open source", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { unmount } = setup();
    expect(screen.getByRole("button", { name: "openEmptyWorkspace" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "tabRecordings" }));
    expect(screen.getByTestId("live-recordings")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "openEmptyWorkspace" })).toBeNull();
    unmount();

    hasPlayer = true;
    render(<Start />);
    fireEvent.click(screen.getByRole("button", { name: "tabRecordings" }));
    expect(screen.getByRole("button", { name: "backToWorkspace" })).toBeTruthy();
    hasPlayer = false;
    vi.unstubAllGlobals();
  });

  it("enters an empty workspace from the footer, or goes back to an open source", () => {
    const close = vi.fn();
    (useWorkspaceActions as Mock).mockReturnValue({
      dialogActions: { dataSource: { open: mockOpenDialog, close } },
    });
    const { unmount } = setup();
    fireEvent.click(screen.getByRole("button", { name: "openEmptyWorkspace" }));
    expect(close).toHaveBeenCalledOnce();
    unmount();

    hasPlayer = true;
    render(<Start />);
    expect(screen.queryByRole("button", { name: "openEmptyWorkspace" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "backToWorkspace" }));
    expect(close).toHaveBeenCalledTimes(2);
    hasPlayer = false;
  });

  it("shows the last folder's page from the start, so that nothing moves once it has opened", () => {
    setup();
    const folder = { recordings: [], open: mockOpenRecording };
    const title = () => screen.queryByRole("heading", { name: "startTitle" });
    const show = (state: object) => {
      vi.mocked(useCatalogFolder).mockReturnValue({ ...folder, ...state } as never);
      cleanup();
      const { rerender } = render(<Start />);
      return (next: object) => {
        vi.mocked(useCatalogFolder).mockReturnValue({ ...folder, ...next } as never);
        rerender(<Start />);
      };
    };

    // The first time nothing tells that a folder is coming
    let update = show({ isRestoring: true });
    expect(title()).toBeInTheDocument();
    expect(screen.queryByTestId("catalog")).not.toBeInTheDocument();
    update({ isRestoring: false, name: "drives" });
    expect(title()).not.toBeInTheDocument();
    expect(screen.getByTestId("catalog")).toBeInTheDocument();

    // The next start knows
    update = show({ isRestoring: true });
    expect(title()).not.toBeInTheDocument();
    expect(screen.queryByTestId("catalog")).not.toBeInTheDocument();
    // The browser no longer lets the app read it
    update({ isRestoring: false });
    expect(title()).toBeInTheDocument();
    expect(screen.getByTestId("catalog")).toBeInTheDocument();
    show({ isRestoring: true });
    expect(title()).toBeInTheDocument();
  });

  it("offers to open a folder when the last one never answers", () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(LOCAL_STORAGE_START_HAS_FOLDER, "true");
      setup();
      vi.mocked(usePlayerSelection).mockReturnValue({
        ...vi.mocked(usePlayerSelection)(),
        recentsLoaded: false,
      });
      vi.mocked(useCatalogFolder).mockReturnValue({ recordings: [], isRestoring: true } as never);
      cleanup();
      render(<Start />);
      expect(screen.queryByTestId("catalog")).not.toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByTestId("catalog")).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "startTitle" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists recents by file name and opens them", () => {
    setup();

    fireEvent.click(screen.getByText("example.mcap"));
    fireEvent.click(screen.getByText("local.bag"));

    expect(mockSelectRecent).toHaveBeenNthCalledWith(1, "recent-1");
    expect(mockSelectRecent).toHaveBeenNthCalledWith(2, "recent-2");
  });

  it("shows a recent opening, says when it is slow, and opens it again on another tap", async () => {
    vi.useFakeTimers();
    try {
      let finish = () => {};
      mockSelectRecent.mockImplementation(async () => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      });
      setup();

      fireEvent.click(screen.getByText("example.mcap"));
      expect(screen.getByLabelText("openingRecent")).toBeInTheDocument();
      expect(screen.queryByText("recentSlow")).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(8000);
      });
      expect(screen.getByText("recentSlow")).toBeInTheDocument();

      // Not swallowed: another tap tries again, and the hint starts over
      fireEvent.click(screen.getByText("example.mcap"));
      expect(mockSelectRecent).toHaveBeenCalledTimes(2);
      expect(screen.queryByText("recentSlow")).not.toBeInTheDocument();

      await act(async () => {
        finish();
      });
      expect(screen.queryByLabelText("openingRecent")).not.toBeInTheDocument();
    } finally {
      mockSelectRecent.mockImplementation(async () => {});
      vi.useRealTimers();
    }
  });

  it("pins, unpins, removes and clears recents", () => {
    setup();

    fireEvent.click(screen.getByLabelText("pin"));
    fireEvent.click(screen.getByLabelText("unpin"));
    fireEvent.click(screen.getAllByLabelText("removeRecent")[0]!);
    fireEvent.click(screen.getByText("clearRecents"));

    expect(mockTogglePinRecent).toHaveBeenNthCalledWith(1, "recent-1");
    expect(mockTogglePinRecent).toHaveBeenNthCalledWith(2, "recent-2");
    expect(mockRemoveRecent).toHaveBeenCalledWith("recent-1");
    expect(mockClearRecents).toHaveBeenCalled();
  });

  it("opens a typed URL with the detected source and default params", () => {
    setup();

    typeUrl("localhost:9000");
    fireEvent.click(screen.getByText("open"));

    expect(mockSelectSource).toHaveBeenCalledWith("foxglove-websocket", {
      type: "connection",
      params: { url: "ws://localhost:9000", other: "default" },
    });
  });

  it("opens a source picked from the connection type menu with its extra fields", () => {
    setup();

    fireEvent.click(screen.getByRole("button", { name: "connectionType" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "UDP" }));
    fireEvent.change(screen.getByLabelText("Port"), { target: { value: "3000" } });
    fireEvent.click(screen.getByText("open"));

    expect(mockSelectSource).toHaveBeenCalledWith("udp", {
      type: "connection",
      params: { port: "3000" },
    });
  });

  it("mounts each device section on Live and treats an address as a search", () => {
    const section = vi.fn(({ query }: { query: string }) => <span>First: {query}</span>);
    setup(mockRecentSources, [
      { ...wsSource, id: "one", hidden: true, LiveDevices: section },
      { ...wsSource, id: "two", LiveDevices: ({ query }) => <span>Second: {query}</span> },
    ]);
    expect(section).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "tabLive" }));
    const search = screen.getByRole("searchbox", { name: "searchLiveDevices" });
    const url = mockRecentSources[0]!.title;
    fireEvent.change(search, { target: { value: url } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(screen.getByText(`First: ${url}`)).toBeInTheDocument();
    expect(screen.getByText(`Second: ${url}`)).toBeInTheDocument();
    expect(mockSelectRecent).not.toHaveBeenCalled();
    expect(mockSelectSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "tabAll" }));
    expect(screen.queryByText(`First: ${url}`)).not.toBeInTheDocument();
  });

  it("switches from Live device search to the focused address field for Open Connection", () => {
    const start = setup();
    fireEvent.click(screen.getByRole("button", { name: "tabLive" }));
    const deviceSearch = screen.getByRole("searchbox", { name: "searchLiveDevices" });
    deviceSearch.focus();
    act(() => {
      start.ref.current!.focusAddress();
    });
    expect(screen.getByRole("button", { name: "tabAll" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByPlaceholderText("openUrlPlaceholder")).toHaveFocus();
  });

  it("shows an empty Live tab when no device source is available", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "tabLive" }));
    expect(screen.getByText("noLiveDeviceSources")).toBeInTheDocument();
  });

  it("reopens a typed account-backed recent through its original transport", () => {
    const url = "ws://example:8765";
    setup([{ id: "saved", title: url, type: "connection", sourceId: "custom" }]);
    typeUrl(url);
    fireEvent.click(screen.getByText("open"));
    expect(mockSelectRecent).toHaveBeenCalledWith("saved");
  });

  it("keeps hidden account-backed sources out of the connection type menu", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "connectionType" }));
    expect(screen.queryByRole("menuitem", { name: "Custom connection" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Foxglove WebSocket" })).toBeDefined();
  });

  it("replaces a prefilled default URL when switching connection types", () => {
    setup();
    const box = screen.getByPlaceholderText("openUrlPlaceholder");
    const pick = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name: "connectionType" }));
      fireEvent.click(screen.getByRole("menuitem", { name }));
    };

    pick("Foxglove WebSocket");
    expect(box).toHaveValue("ws://localhost:8765");
    pick("Rosbridge");
    expect(box).toHaveValue("ws://localhost:9090");

    typeUrl("ws://robot:1234");
    pick("Foxglove WebSocket");
    expect(box).toHaveValue("ws://robot:1234");
  });

  it("re-opens the matching recent for a previously used URL", () => {
    setup();

    typeUrl("ws://localhost:8766/dir/example.mcap");
    fireEvent.click(screen.getByText("open"));

    expect(mockSelectRecent).toHaveBeenCalledWith("recent-1");
    expect(mockSelectSource).not.toHaveBeenCalled();
  });

  it("picks a typed URL for a comparison without the matching recent's stored settings", () => {
    setup();
    useSourcePick.setState({ pick: { label: "recording B", deliver: () => {} } });
    try {
      typeUrl("ws://localhost:8766/dir/example.mcap");
      fireEvent.click(screen.getByText("open"));

      expect(mockSelectRecent).not.toHaveBeenCalled();
      expect(mockSelectSource).toHaveBeenCalledWith(
        "foxglove-websocket",
        expect.objectContaining({
          type: "connection",
          params: expect.objectContaining({ url: "ws://localhost:8766/dir/example.mcap" }),
        }),
      );
    } finally {
      useSourcePick.setState({ pick: undefined });
    }
  });

  it("opens a pasted list as separate recording URLs", () => {
    setup();
    const urls = ["https://example.com/first.mcap", "https://example.com/second.mcap"];
    typeUrl(urls.join(", "));
    fireEvent.click(screen.getByText("open"));

    expect(mockSelectSource).toHaveBeenCalledWith("remote-file", {
      type: "connection",
      params: { url: undefined },
      urls,
    });
  });

  it("connects to a pasted WebTransport bridge link instead of opening a catalog", () => {
    setup();
    const url = `https://192.0.2.10:8766/#sha256=${"ab".repeat(32)}`;
    typeUrl(url);
    fireEvent.click(screen.getByText("open"));

    expect(mockSelectSource).toHaveBeenCalledWith(
      "foxglove-websocket",
      expect.objectContaining({ params: expect.objectContaining({ url }) }),
    );
  });

  it("opens a link with the source it names, not the one a recent used for that address", () => {
    setup([
      {
        id: "r1",
        type: "connection",
        sourceId: "foxglove-websocket",
        title: "ws://localhost:9091",
      },
    ]);
    typeUrl("https://viewer.example/?ds=rosbridge-websocket&ds.url=ws://localhost:9091");
    fireEvent.click(screen.getByText("open"));

    expect(mockSelectRecent).not.toHaveBeenCalled();
    expect(mockSelectSource).toHaveBeenCalledWith(
      "rosbridge-websocket",
      expect.objectContaining({ params: expect.objectContaining({ url: "ws://localhost:9091" }) }),
    );
  });

  it("disables open for URLs without a matching source", () => {
    setup();

    typeUrl("ftp://example.com/page");

    expect(screen.getByText("open").closest("button")).toBeDisabled();
    expect(screen.getByText("unrecognizedUrl")).toBeInTheDocument();
  });

  it("opens and remembers HTTP catalogs, including extensionless endpoints", () => {
    setup();
    typeUrl("https://example.com/catalog");
    fireEvent.keyDown(screen.getByPlaceholderText("openUrlPlaceholder"), { key: "Enter" });

    expect(useCatalogUrl).toHaveBeenCalledWith("https://example.com/catalog");
    expect(screen.getByRole("combobox", { name: "catalogSource" })).toHaveTextContent(
      "Hosted catalog",
    );
    expect(screen.getByPlaceholderText("openUrlPlaceholder")).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "manageCatalogs" }));
    fireEvent.change(screen.getByRole("textbox", { name: "filterCatalogs" }), {
      target: { value: "Hosted" },
    });
    fireEvent.click(screen.getByRole("switch", { name: "showCatalogNamed" }));
    expect(screen.getByRole("switch", { name: "showCatalogNamed" })).not.toBeChecked();
  });

  it("keeps additional local catalogs in separate slots and restores them after reopening", async () => {
    const dialog = setup();
    fireEvent.click(screen.getByText("tabCatalog"));
    fireEvent.click(screen.getByRole("button", { name: "addLocalCatalog" }));
    const firstSlot = vi.mocked(useCatalogFolder).mock.lastCall?.[0];
    fireEvent.click(screen.getByRole("button", { name: "addLocalCatalog" }));
    const secondSlot = vi.mocked(useCatalogFolder).mock.lastCall?.[0];
    expect(firstSlot).toBeDefined();
    expect(secondSlot).toBeDefined();
    expect(secondSlot).not.toBe(firstSlot);

    dialog.unmount();
    setup();
    fireEvent.click(screen.getByText("tabCatalog"));
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "catalogSource" }));
    expect(await screen.findAllByRole("option", { name: "newLocalFolder" })).toHaveLength(2);
  });

  it("opens the top search match on Enter, a recent before a catalog recording", () => {
    setup();
    const box = screen.getByPlaceholderText("openUrlPlaceholder");

    typeUrl("bag");
    expect(screen.getByText(/^enterOpens/)).toBeInTheDocument();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(mockSelectRecent).toHaveBeenCalledWith("recent-2");

    typeUrl("drive");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(mockOpenRecording).toHaveBeenCalledWith(expect.objectContaining({ name: "drive.mcap" }));
    expect(mockSelectSource).not.toHaveBeenCalled();
  });

  it("opens the first catalog row in the table's sort order on Enter", () => {
    setup([]);
    const box = screen.getByPlaceholderText("openUrlPlaceholder");
    typeUrl("topic:/camera");

    // Default sort is newest first; both start together, so the later folder entry leads.
    fireEvent.keyDown(box, { key: "Enter" });
    expect(mockOpenRecording).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "drive.mcap" }),
    );

    fireEvent.click(screen.getByText("sortByNameDesc"));
    fireEvent.keyDown(box, { key: "Enter" });
    expect(mockOpenRecording).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "local.bag" }),
    );
  });

  it("treats search filters that look like host:port as a search", () => {
    setup();

    typeUrl("since:2026");

    expect(screen.queryByText("unrecognizedUrl")).not.toBeInTheDocument();
    expect(screen.getByTestId("catalog")).toHaveTextContent("since:2026");
  });

  it("opens the file dialog, also where the browser has no showOpenFilePicker", () => {
    expect("showOpenFilePicker" in window).toBe(false);
    setup();

    fireEvent.click(screen.getByText("openLocalFiles"));

    expect(mockOpenDialog).toHaveBeenCalledWith("file");
  });

  it("shows the first recents and expands to all", () => {
    setup(
      Array.from({ length: 12 }, (_, i) => ({
        id: `id-${i}`,
        title: `file-${i}.mcap`,
      })),
    );

    expect(screen.getByText("file-4.mcap")).toBeInTheDocument();
    expect(screen.queryByText("file-11.mcap")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("showAllRecents 12"));
    expect(screen.getByText("file-11.mcap")).toBeInTheDocument();
  });

  it("shows the catalog summary of a recent file", () => {
    setup();

    expect(screen.getByText(/1:30.* · topicCount 1/)).toBeInTheDocument();
  });

  it("searches recents by name and by catalog topics, and passes the query to the catalog", () => {
    setup();
    const search = screen.getByPlaceholderText("openUrlPlaceholder");

    fireEvent.change(search, { target: { value: "example" } });
    expect(screen.getByText("example.mcap")).toBeInTheDocument();
    expect(screen.queryByText("local.bag")).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "topic:/camera" } });
    expect(screen.queryByText("example.mcap")).not.toBeInTheDocument();
    expect(screen.getByText("local.bag")).toBeInTheDocument();
    expect(screen.getByTestId("catalog")).toHaveTextContent("topic:/camera");

    fireEvent.change(search, { target: { value: "nothing-matches" } });
    expect(screen.getByText("noRecentMatches")).toBeInTheDocument();
  });

  it("filters recents by source kind on the Recent tab only", () => {
    setup();
    expect(screen.queryByText("kindFile")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("tabRecent"));
    fireEvent.click(screen.getByText("kindFile"));
    expect(screen.queryByText("example.mcap")).not.toBeInTheDocument();
    expect(screen.getByText("local.bag")).toBeInTheDocument();

    fireEvent.click(screen.getByText("kindLive"));
    expect(screen.getByText("example.mcap")).toBeInTheDocument();
    expect(screen.queryByText("local.bag")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("tabAll"));
    expect(screen.getByText("local.bag")).toBeInTheDocument();
    expect(screen.getByTestId("catalog")).toBeInTheDocument();
  });

  it("shows only the catalog or only the recents on their tabs", () => {
    setup();

    fireEvent.click(screen.getByText("tabCatalog"));
    expect(screen.getByTestId("catalog")).toBeInTheDocument();
    expect(screen.queryByText("recentDataSources")).not.toBeInTheDocument();
    expect(screen.queryByText("kindFile")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("tabRecent"));
    expect(screen.getByText("recentDataSources")).toBeInTheDocument();
    expect(screen.queryByTestId("catalog")).not.toBeInTheDocument();
  });

  it("keeps the first steps in place while typing, and offers sample data on every tab", () => {
    setup();
    expect(screen.getByText("openLocalFilesHint")).toBeInTheDocument();
    typeUrl("drive");
    expect(screen.getByText("openLocalFilesHint")).toBeInTheDocument();

    for (const tab of ["tabAll", "tabCatalog", "tabRecent", "tabRecordings", "tabLive"]) {
      fireEvent.click(screen.getByText(tab));
      fireEvent.click(screen.getByText("exploreSampleData"));
      expect(mockOpenDialog).toHaveBeenLastCalledWith("demo");
      expect(screen.getByText("openPanelGuide")).toBeInTheDocument();
    }
    expect(mockOpenDialog).toHaveBeenCalledTimes(5);
  });

  it("does not render recent sources section if there are no recent sources", () => {
    setup([]);

    expect(screen.queryByText("recentDataSources")).not.toBeInTheDocument();
  });
});
