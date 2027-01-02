/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import type { Mock } from "vitest";

import { useAgentStatus } from "@digitalis/suite-base/components/AgentChat/agentStatus";
import { contributedCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import { loadPanelArea } from "@digitalis/suite-base/components/LazyPanelArea";
import {
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import Sidebars from "@digitalis/suite-base/components/Sidebars";
import { SidebarItem } from "@digitalis/suite-base/components/Sidebars/types";
import { SESSION_STORAGE_LAYOUT_LINK } from "@digitalis/suite-base/constants/browserStorageKeys";
import {
  CurrentLayoutActions,
  useCurrentLayoutActions,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useEvents } from "@digitalis/suite-base/context/EventsContext";
import { useLayoutManager } from "@digitalis/suite-base/context/LayoutManagerContext";
import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useWorkspaceStore } from "@digitalis/suite-base/context/Workspace/WorkspaceContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useAppConfigurationValue } from "@digitalis/suite-base/hooks";
import useAlertCount from "@digitalis/suite-base/hooks/useAlertCount";
import { useHandleFiles } from "@digitalis/suite-base/hooks/useHandleFiles";
import { useLayoutTransfer } from "@digitalis/suite-base/hooks/useLayoutTransfer";
import { rememberPlaybackForReload } from "@digitalis/suite-base/hooks/useServiceWorkerUpdate";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import WorkspaceContextProvider from "@digitalis/suite-base/providers/WorkspaceContextProvider";
import { closeToast, showToast } from "@digitalis/suite-base/ui/toast";
import { useAppLaunch } from "@digitalis/suite-base/util/appLaunch";
import { parseAppURLState } from "@digitalis/suite-base/util/appURLState";
import { isPageReload } from "@digitalis/suite-base/util/isPageReload";
import { encodeSharedLayout } from "@digitalis/suite-base/util/shareLink";

import Workspace from "./Workspace";

// ── style ─────────────────────────────────────────────────────────────────────
// ── external libs ─────────────────────────────────────────────────────────────
vi.mock("i18next", () => ({ t: (key: string) => key }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  Trans: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock("@digitalis/log", () => ({
  __esModule: true,
  default: { getLogger: () => ({ debug: vi.fn(), error: vi.fn() }) },
}));

vi.mock("@digitalis/suite-base/ui/toast", () => ({ showToast: vi.fn(), closeToast: vi.fn() }));
let mockNarrow = false;
vi.mock("@digitalis/suite-base/hooks/useNarrowWindow", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNarrowWindow: () => mockNarrow,
}));

// ── components (rendered as null — Sidebars is the exception below) ────────────
vi.mock("@digitalis/suite-base/components/Sidebars", () => ({
  __esModule: true,
  default: vi.fn(() => undefined),
}));
vi.mock("@digitalis/suite-base/components/AppBar", () => ({
  AppBar: () => undefined,
}));
vi.mock("@digitalis/suite-base/components/AlertList/AlertsList", () => ({
  AlertsList: () => undefined,
}));
vi.mock("@digitalis/suite-base/components/DataSourceDialog/DataSourceDialog", () => ({
  DataSourceDialog: () => undefined,
}));
vi.mock("@digitalis/suite-base/components/DocumentDropListener", () => ({
  __esModule: true,
  default: () => undefined,
}));
vi.mock("@digitalis/suite-base/components/EventsList", () => ({
  EventsList: () => undefined,
}));
vi.mock("@digitalis/suite-base/components/KeyListener", () => ({
  __esModule: true,
  default: () => undefined,
}));
vi.mock("@digitalis/suite-base/components/LayoutBrowser", () => ({
  __esModule: true,
  default: () => undefined,
}));
const { mockPanelLayoutMount } = vi.hoisted(() => ({ mockPanelLayoutMount: vi.fn() }));
vi.mock("@digitalis/suite-base/components/PanelLayout", async () => {
  const { useEffect } = await import("react");
  return {
    __esModule: true,
    default: function MockPanelLayout() {
      useEffect(() => {
        mockPanelLayoutMount();
      }, []);
      return undefined;
    },
  };
});
vi.mock("@digitalis/suite-base/components/PanelSettings", () => ({
  __esModule: true,
  default: () => undefined,
}));
vi.mock("@digitalis/suite-base/components/PlaybackControls", () => ({
  __esModule: true,
  default: () => undefined,
}));
vi.mock("@digitalis/suite-base/components/Stack", () => ({
  __esModule: true,
  default: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock("@digitalis/suite-base/components/StudioLogsSettings/StudioLogsSettings", () => ({
  StudioLogsSettings: () => undefined,
}));
vi.mock("@digitalis/suite-base/components/SyncAdapters", () => ({
  SyncAdapters: () => undefined,
}));
vi.mock("@digitalis/suite-base/components/TopicList/TopicList", () => ({
  TopicList: () => undefined,
}));
vi.mock("@digitalis/suite-base/components/VariablesList", () => ({
  __esModule: true,
  default: () => undefined,
}));
// Only WebMcp waits for this. It isn't tested here, and would load at a random moment of any test,
// which React reports as an error.
vi.mock("@digitalis/suite-base/util/whenIdle", () => ({
  whenIdle: async () => {
    await new Promise(() => {});
  },
}));
vi.mock("@digitalis/suite-base/components/WorkspaceDialogs", () => ({
  WorkspaceDialogs: () => undefined,
}));

// ── providers ─────────────────────────────────────────────────────────────────
vi.mock("@digitalis/suite-base/providers/WorkspaceContextProvider", () => ({
  __esModule: true,
  default: vi.fn(({ children }: React.PropsWithChildren) => <>{children}</>),
}));
vi.mock("@digitalis/suite-base/providers/PanelStateContextProvider", () => ({
  PanelStateContextProvider: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

// ── hooks ─────────────────────────────────────────────────────────────────────
vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipeline: vi.fn(),
  useMessagePipelineGetter: vi.fn(),
}));
vi.mock("@digitalis/suite-base/context/CurrentLayoutContext", () => ({
  useCurrentLayoutSelector: vi.fn().mockReturnValue(undefined),
  useCurrentLayoutActions: vi.fn().mockReturnValue({
    setSelectedLayoutId: vi.fn(),
  }),
}));
vi.mock("@digitalis/suite-base/context/EventsContext", () => ({
  useEvents: vi.fn(),
}));
vi.mock("@digitalis/suite-base/context/LayoutManagerContext", () => ({
  useLayoutManager: vi.fn().mockReturnValue({
    getLayouts: vi.fn().mockResolvedValue([]),
    deleteLayout: vi.fn().mockResolvedValue(undefined),
    saveNewLayout: vi.fn().mockResolvedValue({ id: "test-layout-id" }),
  }),
}));
vi.mock("@digitalis/suite-base/context/PlayerSelectionContext", () => ({
  usePlayerSelection: vi.fn(),
}));
vi.mock("@digitalis/suite-base/context/Workspace/WorkspaceContext", () => ({
  useWorkspaceStore: vi.fn(),
}));
vi.mock("@digitalis/suite-base/context/Workspace/useWorkspaceActions", () => ({
  useWorkspaceActions: vi.fn(),
}));
vi.mock("@digitalis/suite-base/hooks", () => ({
  useAppConfigurationValue: vi.fn(),
}));
vi.mock("@digitalis/suite-base/hooks/useAlertCount", () => ({
  __esModule: true,
  default: vi.fn(),
}));
vi.mock("@digitalis/suite-base/hooks/useAutomaticLayout", () => ({
  useAutomaticLayout: () => false,
}));
vi.mock("@digitalis/suite-base/hooks/useOfferOverview", () => ({ useOfferOverview: vi.fn() }));
vi.mock("@digitalis/suite-base/hooks/useHandleFiles", () => ({
  useHandleFiles: vi.fn(),
}));
vi.mock("@digitalis/suite-base/hooks/useLayoutTransfer", () => ({
  useLayoutTransfer: vi.fn().mockReturnValue({
    parseAndInstallLayout: vi.fn().mockResolvedValue({ id: "default-layout-id" }),
    importLayout: vi.fn(),
    exportLayout: vi.fn(),
  }),
}));
vi.mock("@digitalis/suite-base/hooks/useSeekTimeFromCLI", () => ({
  __esModule: true,
  default: vi.fn(),
}));
vi.mock("@digitalis/suite-base/panels/Plot/hooks/useStructureItemsStoreManager", () => ({
  useStructureItemsStoreManager: vi.fn(),
}));
vi.mock("@digitalis/suite-base/util/appURLState", () => ({
  parseAppURLState: vi.fn().mockReturnValue(undefined),
}));
vi.mock("@digitalis/suite-base/util/isPageReload", () => ({
  isPageReload: vi.fn().mockReturnValue(false),
}));
vi.mock("@digitalis/suite-base/util/broadcast/useBroadcast", () => ({
  __esModule: true,
  default: vi.fn(),
}));

// ── helpers ───────────────────────────────────────────────────────────────────

const MockedSidebars = Sidebars as unknown as Mock;

const mockPipelineContext = {
  playerState: {
    presence: PlayerPresence.NOT_PRESENT,
    playerId: "",
    activeData: undefined,
    alerts: [],
  },
  startPlayback: undefined,
  pausePlayback: undefined,
  seekPlayback: undefined,
  playUntil: undefined,
};

const mockWorkspaceStore = {
  dialogs: {
    dataSource: { open: false, activeDataSource: undefined, item: undefined },
    preferences: { open: false, initialTab: undefined },
  },
  sidebars: {
    left: { item: undefined, open: false, size: undefined },
    right: { item: undefined, open: false, size: undefined },
  },
};

const mockWorkspaceActions = {
  dialogActions: {
    dataSource: { open: vi.fn(), close: vi.fn() },
    preferences: { open: vi.fn() },
    openFile: { open: vi.fn().mockResolvedValue(undefined) },
  },
  sidebarActions: {
    left: { setOpen: vi.fn(), selectItem: vi.fn(), setSize: vi.fn() },
    right: { setOpen: vi.fn(), selectItem: vi.fn(), setSize: vi.fn() },
  },
};

describe("Workspace - alerts badge in leftSidebarItems", () => {
  beforeEach(() => {
    (useMessagePipeline as Mock).mockImplementation(
      (selector: (ctx: typeof mockPipelineContext) => unknown) => selector(mockPipelineContext),
    );
    (useMessagePipelineGetter as Mock).mockReturnValue(() => mockPipelineContext);
    (useWorkspaceStore as Mock).mockImplementation(
      (selector: (store: typeof mockWorkspaceStore) => unknown) => selector(mockWorkspaceStore),
    );
    (useWorkspaceActions as Mock).mockReturnValue(mockWorkspaceActions);
    (usePlayerSelection as Mock).mockReturnValue({
      availableSources: [],
      selectSource: vi.fn().mockResolvedValue(true),
    });
    (useAlertCount as Mock).mockReturnValue({
      playerAlerts: [],
      sessionAlerts: [],
      alertCount: 0,
    });
    (useHandleFiles as Mock).mockReturnValue({ handleFiles: vi.fn() });
    (useAppConfigurationValue as Mock).mockReturnValue([false]);
    (useEvents as Mock).mockImplementation(
      (selector: (store: { eventsSupported: boolean; selectEvent: Mock }) => unknown) =>
        selector({ eventsSupported: false, selectEvent: vi.fn() }),
    );
  });

  afterEach(() => {
    MockedSidebars.mockClear();
  });

  it("remounts the panels when the player changes and keeps them for the same player", async () => {
    // Given: Sidebars renders its children so the panel layout mounts
    MockedSidebars.mockImplementation(({ children }: React.PropsWithChildren) => <>{children}</>);
    mockPanelLayoutMount.mockClear();
    let pipeline = {
      ...mockPipelineContext,
      playerState: { ...mockPipelineContext.playerState, playerId: "first" },
    };
    (useMessagePipeline as Mock).mockImplementation((selector: (ctx: typeof pipeline) => unknown) =>
      selector(pipeline),
    );
    await loadPanelArea();
    const { rerender } = render(<Workspace />);
    // Lets the lazy children finish loading inside act.
    await act(async () => {});
    expect(mockPanelLayoutMount).toHaveBeenCalledTimes(1);

    // When: the same player re-renders
    pipeline = { ...pipeline };
    rerender(<Workspace />);

    // Then: the panels are kept
    expect(mockPanelLayoutMount).toHaveBeenCalledTimes(1);

    // When: a different player takes over
    pipeline = { ...pipeline, playerState: { ...pipeline.playerState, playerId: "second" } };
    rerender(<Workspace />);

    // Then: the panels remount
    expect(mockPanelLayoutMount).toHaveBeenCalledTimes(2);
    MockedSidebars.mockImplementation(() => undefined);
  });

  it("offers the sidebar tabs in the command palette", () => {
    render(<Workspace />);
    const run = (id: string) => {
      act(() => {
        contributedCommands().find((command) => command.id === id)!.run!();
      });
    };
    run("view.sidebar.topics");
    expect(mockWorkspaceActions.sidebarActions.left.selectItem).toHaveBeenLastCalledWith("topics");
    const { focusRequest } = useAgentStatus.getState();
    run("view.sidebar.agent");
    expect(mockWorkspaceActions.sidebarActions.right.selectItem).toHaveBeenLastCalledWith("agent");
    expect(useAgentStatus.getState().focusRequest).toBe(focusRequest + 1);
  });

  it("should not set badge on alerts sidebar item when alertCount is 0", () => {
    // Given
    (useAlertCount as Mock).mockReturnValue({
      playerAlerts: [],
      sessionAlerts: [],
      alertCount: 0,
    });

    // When
    render(<Workspace />);

    // Then
    const leftItems = MockedSidebars.mock.lastCall?.[0]?.leftItems as Map<string, SidebarItem>;
    expect(leftItems.get("alerts")?.badge).toBeUndefined();
  });

  it("should set badge with count and error color on alerts sidebar item when alertCount > 0", () => {
    // Given
    (useAlertCount as Mock).mockReturnValue({
      playerAlerts: [{ message: "err", severity: "error" }],
      sessionAlerts: [],
      alertCount: 1,
    });

    // When
    render(<Workspace />);

    // Then
    const leftItems = MockedSidebars.mock.lastCall?.[0]?.leftItems as Map<string, SidebarItem>;
    expect(leftItems.get("alerts")?.badge).toEqual({ count: 1, color: "error" });
  });

  it("should reflect the exact alertCount in the badge", () => {
    // Given
    (useAlertCount as Mock).mockReturnValue({
      playerAlerts: [],
      sessionAlerts: [],
      alertCount: 5,
    });

    // When
    render(<Workspace />);

    // Then
    const leftItems = MockedSidebars.mock.lastCall?.[0]?.leftItems as Map<string, SidebarItem>;
    expect(leftItems.get("alerts")?.badge?.count).toBe(5);
  });
});

describe("Workspace - Open screen", () => {
  let presence: PlayerPresence;
  let playerId: string;
  beforeEach(() => {
    vi.clearAllMocks();
    presence = PlayerPresence.NOT_PRESENT;
    playerId = "";
    (useMessagePipeline as Mock).mockImplementation(
      (selector: (ctx: typeof mockPipelineContext) => unknown) =>
        selector({
          ...mockPipelineContext,
          playerState: { ...mockPipelineContext.playerState, presence, playerId },
        }),
    );
    (useMessagePipelineGetter as Mock).mockReturnValue(() => mockPipelineContext);
    (useWorkspaceStore as Mock).mockImplementation(
      (selector: (store: typeof mockWorkspaceStore) => unknown) => selector(mockWorkspaceStore),
    );
    (useWorkspaceActions as Mock).mockReturnValue(mockWorkspaceActions);
    (usePlayerSelection as Mock).mockReturnValue({
      availableSources: [],
      selectSource: vi.fn().mockResolvedValue(true),
    });
    (useAlertCount as Mock).mockReturnValue({ playerAlerts: [], sessionAlerts: [], alertCount: 0 });
    (useHandleFiles as Mock).mockReturnValue({ handleFiles: vi.fn() });
    (useAppConfigurationValue as Mock).mockReturnValue([false]);
    (useEvents as Mock).mockImplementation(
      (selector: (store: { eventsSupported: boolean; selectEvent: Mock }) => unknown) =>
        selector({ eventsSupported: false, selectEvent: vi.fn() }),
    );
  });

  const initialDataSourceDialog = () =>
    (WorkspaceContextProvider as unknown as Mock).mock.lastCall?.[0]?.initialState?.dialogs
      ?.dataSource as { open: boolean; item?: string };

  it("starts on the Open screen, whatever an old 'don't show on startup' setting says", () => {
    (useAppConfigurationValue as Mock).mockReturnValue([false]);
    render(<Workspace deepLinks={["http://localhost/"]} />);
    expect(initialDataSourceDialog()).toMatchObject({ open: true, item: "start" });
  });

  describe("after a reload", () => {
    beforeEach(() => {
      sessionStorage.setItem(
        "lichtblick.lastFileSource",
        '{"sourceId":"mcap-local-file","pickTitle":"example.mcap"}',
      );
    });
    afterEach(() => {
      mockNarrow = false;
      sessionStorage.clear();
      window.history.replaceState(undefined, "", "/");
    });

    it("asks for a file the browser can't reopen, until a source opens", () => {
      const { rerender } = render(<Workspace />);
      expect(showToast).toHaveBeenCalledOnce();
      const [, { key, action }] = vi.mocked(showToast).mock.lastCall as [
        string,
        { key: string; action: (key: string) => React.ReactElement },
      ];
      const { getByText } = render(action(key));
      fireEvent.click(getByText("openDialog:chooseFile"));
      expect(mockWorkspaceActions.dialogActions.openFile.open).toHaveBeenCalledOnce();

      vi.mocked(closeToast).mockClear();
      presence = PlayerPresence.INITIALIZING;
      rerender(<Workspace />);
      expect(closeToast).toHaveBeenCalledWith(key);
    });

    it.each([
      { name: "example.mcap", seeks: 1 },
      { name: "other.mcap", seeks: 0 },
    ])("continues at the time only in the file it asked for ($name)", ({ name, seeks }) => {
      const seek = vi.fn();
      presence = PlayerPresence.PRESENT;
      (useMessagePipeline as Mock).mockImplementation(
        (selector: (ctx: typeof mockPipelineContext) => unknown) =>
          selector({
            ...mockPipelineContext,
            playerState: { ...mockPipelineContext.playerState, presence },
            seekPlayback: seek as unknown as undefined,
          }),
      );
      (usePlayerSelection as Mock).mockReturnValue({
        availableSources: [],
        selectSource: vi.fn().mockResolvedValue(true),
        selectedRecordings: [new File(["a"], name)],
      });
      (parseAppURLState as Mock).mockReturnValue({ time: { sec: 7, nsec: 0 } });
      render(<Workspace deepLinks={["http://localhost/?time=7"]} />);
      expect(seek).toHaveBeenCalledTimes(seeks);
      (parseAppURLState as Mock).mockReturnValue(undefined);
    });

    it("doesn't ask when a link opens a source", () => {
      window.history.replaceState(undefined, "", "/?ds=remote-file");
      render(<Workspace />);
      expect(showToast).not.toHaveBeenCalled();
    });

    it.each([
      ["right", { left: false, right: true }],
      ["left", { left: true, right: false }],
      ["", { left: false, right: false }],
      [undefined, { left: false, right: false }],
    ])("a narrow window returns to its page (%s)", (page, open) => {
      mockNarrow = true;
      if (page != undefined) {
        sessionStorage.setItem("digitalis.narrowSidebar", page);
      }
      render(<Workspace />);
      const { left, right } = mockWorkspaceActions.sidebarActions;
      expect(left.setOpen).toHaveBeenCalledExactlyOnceWith(open.left);
      expect(right.setOpen).toHaveBeenCalledExactlyOnceWith(open.right);
    });
  });

  it("goes straight to the workspace for a link that opens a source", () => {
    (parseAppURLState as Mock).mockReturnValue({ ds: "remote-file", dsParams: {} });
    render(<Workspace deepLinks={["http://localhost/?ds=remote-file"]} />);
    expect(initialDataSourceDialog()).toMatchObject({ open: false, item: undefined });
    (parseAppURLState as Mock).mockReturnValue(undefined);
  });

  it.each([
    [false, 1],
    [true, 0],
  ])("a link whose source opened=%s shows the Open screen %i time(s)", async (opened, times) => {
    (parseAppURLState as Mock).mockReturnValue({ ds: "remote-file", dsParams: {} });
    (usePlayerSelection as Mock).mockReturnValue({
      availableSources: [],
      selectSource: vi.fn().mockResolvedValue(opened),
    });
    render(<Workspace deepLinks={["http://localhost/?ds=remote-file"]} />);
    await act(async () => {});
    expect(mockWorkspaceActions.dialogActions.dataSource.open).toHaveBeenCalledTimes(times);
    (parseAppURLState as Mock).mockReturnValue(undefined);
  });

  it("leaves the Open screen when a source opens and returns to it when the source closes", () => {
    const { rerender } = render(<Workspace />);
    expect(mockWorkspaceActions.dialogActions.dataSource.open).not.toHaveBeenCalled();

    presence = PlayerPresence.INITIALIZING;
    rerender(<Workspace />);
    expect(mockWorkspaceActions.dialogActions.dataSource.close).toHaveBeenCalled();

    presence = PlayerPresence.PRESENT;
    rerender(<Workspace />);
    expect(mockWorkspaceActions.dialogActions.dataSource.open).not.toHaveBeenCalled();

    presence = PlayerPresence.NOT_PRESENT;
    rerender(<Workspace />);
    expect(mockWorkspaceActions.dialogActions.dataSource.open).toHaveBeenCalledExactlyOnceWith(
      "start",
    );
  });

  it("stays on the Open screen when the open source has loaded something", () => {
    // Given an open recording, and the Open screen opened over it
    const { close } = mockWorkspaceActions.dialogActions.dataSource;
    playerId = "first";
    presence = PlayerPresence.INITIALIZING;
    const { rerender } = render(<Workspace />);
    expect(close).toHaveBeenCalledOnce();

    // When the recording has loaded, or loads slowly
    for (const next of [
      PlayerPresence.PRESENT,
      PlayerPresence.BUFFERING,
      PlayerPresence.PRESENT,
      PlayerPresence.RECONNECTING,
      PlayerPresence.PRESENT,
    ]) {
      presence = next;
      rerender(<Workspace />);
    }

    // Or a robot starts a new session on the same connection
    playerId = "first, restarted";
    rerender(<Workspace />);

    // Then the Open screen stays
    expect(close).toHaveBeenCalledOnce();

    // And another recording opens the workspace, however far it is
    (useMessagePipelineGetter as Mock).mockReturnValue(() => mockPipelineContext);
    rerender(<Workspace />);
    expect(close).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["an open source", PlayerPresence.PRESENT, 0],
    // Nothing to close: the Open screen shows at once, and a source still opening is cancelled
    ["no source", PlayerPresence.NOT_PRESENT, 1],
  ])("Back on a phone closes the source (%s)", async (_name, initial, timesOpened) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const closeSource = vi.fn();
    (usePlayerSelection as Mock).mockReturnValue({
      availableSources: [],
      selectSource: vi.fn().mockResolvedValue(true),
      closeSource,
    });
    presence = initial;
    (useMessagePipelineGetter as Mock).mockReturnValue(() => ({
      ...mockPipelineContext,
      playerState: { ...mockPipelineContext.playerState, presence },
    }));
    const { unmount } = render(<Workspace />);
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(closeSource).toHaveBeenCalledOnce();
    });
    // With a source, the Open screen follows once its player is gone (see the test above)
    expect(mockWorkspaceActions.dialogActions.dataSource.open).toHaveBeenCalledTimes(timesOpened);
    unmount();
    vi.unstubAllGlobals();
  });

  it("renders no panels behind the Open screen without a source", async () => {
    MockedSidebars.mockImplementation(({ children }: React.PropsWithChildren) => <>{children}</>);
    mockPanelLayoutMount.mockClear();
    const openStore = {
      ...mockWorkspaceStore,
      dialogs: { ...mockWorkspaceStore.dialogs, dataSource: { open: true, item: "start" } },
    };
    (useWorkspaceStore as Mock).mockImplementation(
      (selector: (store: typeof openStore) => unknown) => selector(openStore),
    );
    render(<Workspace />);
    await act(async () => {});
    expect(mockPanelLayoutMount).not.toHaveBeenCalled();
    MockedSidebars.mockImplementation(() => undefined);
  });
});

describe("Workspace - session-based MCAP resolution", () => {
  const mockSelectSource = vi.fn().mockResolvedValue(true);

  beforeEach(() => {
    vi.clearAllMocks();

    (useMessagePipeline as Mock).mockImplementation(
      (selector: (ctx: typeof mockPipelineContext) => unknown) => selector(mockPipelineContext),
    );
    (useMessagePipelineGetter as Mock).mockReturnValue(() => mockPipelineContext);
    (useWorkspaceStore as Mock).mockImplementation(
      (selector: (store: typeof mockWorkspaceStore) => unknown) => selector(mockWorkspaceStore),
    );
    (useWorkspaceActions as Mock).mockReturnValue(mockWorkspaceActions);
    (usePlayerSelection as Mock).mockReturnValue({
      availableSources: [],
      selectSource: mockSelectSource,
    });
    (useAlertCount as Mock).mockReturnValue({
      playerAlerts: [],
      sessionAlerts: [],
      alertCount: 0,
    });
    (useHandleFiles as Mock).mockReturnValue({ handleFiles: vi.fn() });
    (useAppConfigurationValue as Mock).mockReturnValue([false]);
    (useEvents as Mock).mockImplementation(
      (selector: (store: { eventsSupported: boolean; selectEvent: Mock }) => unknown) =>
        selector({ eventsSupported: false, selectEvent: vi.fn() }),
    );
  });

  const protocolCallback = (query: string) =>
    `http://localhost/?protocol=${encodeURIComponent(`web+digitalis://open?${query}`)}`;

  afterEach(() => {
    delete window.launchQueue;
    window.history.replaceState(undefined, "", "/");
  });

  it("opens a cold protocol launch once even when launchQueue delivers its initial URL", async () => {
    const url = protocolCallback("ds=remote-file&ds.url=https://example.com/data.mcap");
    window.history.replaceState(undefined, "", url);
    const setConsumer = vi.fn();
    window.launchQueue = { setConsumer };
    (parseAppURLState as Mock).mockReturnValue({
      ds: "remote-file",
      dsParams: { url: "https://example.com/data.mcap" },
    });
    render(<Workspace deepLinks={[url]} />);
    expect(mockSelectSource).toHaveBeenCalledTimes(1);
    expect(window.location.search).not.toContain("protocol=");
    await act(async () => {
      await setConsumer.mock.calls[0]![0]({ files: [], targetURL: url });
    });
    expect(mockSelectSource).toHaveBeenCalledTimes(1);
    expect(parseAppURLState).toHaveBeenCalledWith(
      expect.objectContaining({
        protocol: "http:",
        search: "?ds=remote-file&ds.url=https://example.com/data.mcap",
      }),
    );
  });

  it("applies the launch that started the app again when it comes later", async () => {
    vi.useFakeTimers();
    try {
      const setConsumer = vi.fn();
      window.launchQueue = { setConsumer };
      const url = protocolCallback("ds=remote-file&ds.url=https://example.com/data.mcap");
      (parseAppURLState as Mock).mockReturnValue({
        ds: "remote-file",
        dsParams: { url: "https://example.com/data.mcap" },
      });
      render(<Workspace deepLinks={[url]} />);
      expect(mockSelectSource).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
        await setConsumer.mock.calls[0]![0]({ files: [], targetURL: url });
      });
      expect(mockSelectSource).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("routes repeated protocol launches in the existing workspace and preserves ordinary launches", async () => {
    const setConsumer = vi.fn();
    window.launchQueue = { setConsumer };
    (parseAppURLState as Mock).mockReturnValue(undefined);
    render(<Workspace />);
    const consume = setConsumer.mock.calls[0]![0] as (params: LaunchParams) => Promise<void>;
    (parseAppURLState as Mock).mockReturnValue({
      ds: "remote-file",
      dsParams: { url: "https://example.com/data.mcap" },
    });
    await act(async () => {
      await consume({
        files: [],
        targetURL: protocolCallback("ds=remote-file&ds.url=https://example.com/data.mcap"),
      });
    });
    expect(mockSelectSource).toHaveBeenCalledTimes(1);
    await act(async () => {
      await consume({ files: [], targetURL: "https://untrusted.example/?protocol=bad" });
      await consume({ files: [], targetURL: "http://localhost/" });
    });
    expect(mockSelectSource).toHaveBeenCalledTimes(1);
    await act(async () => {
      await consume({
        files: [],
        targetURL: protocolCallback("ds=remote-file&ds.url=https://example.com/data.mcap"),
      });
    });
    expect(mockSelectSource).toHaveBeenCalledTimes(2);
  });

  it.each([
    { opened: "the link's own source", selections: 1, file: undefined, seeks: 1 },
    { opened: "another recording", selections: 2, file: "other.mcap", seeks: 0 },
    { opened: "the file the link names", selections: 2, file: "linked.mcap", seeks: 1 },
  ])("seeks $seeks times to a link's time in $opened", async ({ selections, file, seeks }) => {
    const seek = vi.fn();
    let selectionCount = 0;
    const selection = {
      availableSources: [{ id: "mcap-local-file", type: "file" }],
      getSelectionCount: () => selectionCount,
      selectSource: vi.fn(async () => {
        selectionCount++;
        return file == undefined;
      }),
    };
    (usePlayerSelection as Mock).mockReturnValue(selection);
    (parseAppURLState as Mock).mockReturnValue({
      ds: "mcap-local-file",
      dsParams: { name: "linked.mcap" },
      time: { sec: 123, nsec: 0 },
    });
    const { rerender } = render(<Workspace deepLinks={["http://localhost/?ds=mcap-local-file"]} />);
    await act(async () => {});
    expect(selection.selectSource).toHaveBeenCalledTimes(1);
    expect(seek).not.toHaveBeenCalled();

    selectionCount = selections;
    (usePlayerSelection as Mock).mockReturnValue({
      ...selection,
      selectedRecordings: file == undefined ? undefined : [new File([], file)],
    });
    const pipeline = {
      ...mockPipelineContext,
      playerState: {
        ...mockPipelineContext.playerState,
        presence: PlayerPresence.PRESENT,
        playerId: "opened",
      },
      seekPlayback: seek,
    };
    (useMessagePipeline as Mock).mockImplementation((selector: (ctx: typeof pipeline) => unknown) =>
      selector(pipeline),
    );
    await act(async () => {
      rerender(<Workspace deepLinks={["http://localhost/?ds=mcap-local-file"]} />);
    });
    expect(seek).toHaveBeenCalledTimes(seeks);
  });

  it("keeps the open source in the address bar for a launch that only has a time", async () => {
    const setConsumer = vi.fn();
    window.launchQueue = { setConsumer };
    window.history.replaceState(undefined, "", "/?ds=remote-file&ds.url=example.mcap&time=1");
    render(<Workspace />);
    (parseAppURLState as Mock).mockReturnValue({ time: { sec: 123, nsec: 0 } });
    await act(async () => {
      await setConsumer.mock.calls[0]![0]({ files: [], targetURL: protocolCallback("time=123") });
    });
    expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({
      ds: "remote-file",
      "ds.url": "example.mcap",
      time: "123",
    });
  });

  it("applies a launch once across a pipeline change and seeks only the new source", async () => {
    const setConsumer = vi.fn();
    const seek = vi.fn();
    window.launchQueue = { setConsumer };
    let pipeline = {
      ...mockPipelineContext,
      playerState: {
        ...mockPipelineContext.playerState,
        presence: PlayerPresence.PRESENT,
        playerId: "old",
      },
      seekPlayback: seek,
    };
    (useMessagePipeline as Mock).mockImplementation((selector: (ctx: typeof pipeline) => unknown) =>
      selector(pipeline),
    );
    (useMessagePipelineGetter as Mock).mockReturnValue(() => pipeline);
    (parseAppURLState as Mock).mockReturnValue(undefined);
    const { rerender } = render(<Workspace />);
    const consume = setConsumer.mock.calls[0]![0] as (params: LaunchParams) => Promise<void>;
    (parseAppURLState as Mock).mockReturnValue({
      ds: "remote-file",
      dsParams: { url: "https://example.com/data.mcap" },
      time: { sec: 123, nsec: 0 },
    });
    await act(async () => {
      await consume({
        files: [],
        targetURL: protocolCallback("ds=remote-file&ds.url=https://example.com/data.mcap&time=123"),
      });
    });
    expect(mockSelectSource).toHaveBeenCalledTimes(1);
    expect(seek).not.toHaveBeenCalled();
    pipeline = { ...pipeline, playerState: { ...pipeline.playerState, playerId: "new" } };
    (useMessagePipelineGetter as Mock).mockReturnValue(() => pipeline);
    rerender(<Workspace />);
    expect(mockSelectSource).toHaveBeenCalledTimes(1);
    expect(seek).toHaveBeenCalledExactlyOnceWith({ sec: 123, nsec: 0 });
  });

  it.each([
    { name: "example.mcap", resumes: true },
    // the original file failed to reopen and the user opened another one
    { name: "other.mcap", resumes: false },
  ])(
    "after an update reload, resumes playback only of the same recording ($name)",
    ({ name, resumes }) => {
      const seek = vi.fn();
      const play = vi.fn();
      const pipeline = {
        ...mockPipelineContext,
        playerState: {
          ...mockPipelineContext.playerState,
          presence: PlayerPresence.PRESENT,
          urlState: { sourceId: "mcap-local-file" },
          name,
        },
        seekPlayback: seek,
        startPlayback: play,
      };
      (useMessagePipeline as Mock).mockImplementation(
        (selector: (ctx: typeof pipeline) => unknown) => selector(pipeline),
      );
      (useMessagePipelineGetter as Mock).mockReturnValue(() => pipeline);
      (parseAppURLState as Mock).mockReturnValue({ time: { sec: 7, nsec: 0 } });
      rememberPlaybackForReload(JSON.stringify(["mcap-local-file", "example.mcap"]));

      render(<Workspace deepLinks={["http://localhost/?time=7"]} />);

      expect(seek).toHaveBeenCalledExactlyOnceWith({ sec: 7, nsec: 0 });
      expect(play).toHaveBeenCalledTimes(resumes ? 1 : 0);
    },
  );

  it("preserves file launches and reports file read errors", async () => {
    const setConsumer = vi.fn();
    const handleFiles = vi.fn();
    window.launchQueue = { setConsumer };
    (useHandleFiles as Mock).mockReturnValue({ handleFiles });
    (parseAppURLState as Mock).mockReturnValue(undefined);
    render(<Workspace />);
    const consume = setConsumer.mock.calls[0]![0] as (params: LaunchParams) => Promise<void>;
    const file = new File(["data"], "data.mcap");
    const handle = {
      kind: "file",
      getFile: vi.fn().mockResolvedValue(file),
    } as unknown as FileSystemFileHandle;
    await act(async () => {
      await consume({ files: [handle], targetURL: "http://localhost/" });
    });
    expect(handleFiles).toHaveBeenCalledWith([file], [handle]);
    (handle.getFile as Mock).mockRejectedValue(new Error("denied"));
    await act(async () => {
      await consume({ files: [handle] });
    });
    expect(showToast).toHaveBeenCalledWith("Failed to open the launched file", {
      variant: "error",
    });
  });

  it("drops a pending protocol seek when a file launch arrives", async () => {
    const setConsumer = vi.fn();
    const seek = vi.fn();
    window.launchQueue = { setConsumer };
    let pipeline = {
      ...mockPipelineContext,
      playerState: {
        ...mockPipelineContext.playerState,
        presence: PlayerPresence.PRESENT,
        playerId: "old",
      },
      seekPlayback: seek,
    };
    (useMessagePipeline as Mock).mockImplementation((selector: (ctx: typeof pipeline) => unknown) =>
      selector(pipeline),
    );
    (useMessagePipelineGetter as Mock).mockReturnValue(() => pipeline);
    (parseAppURLState as Mock).mockReturnValue(undefined);
    const { rerender } = render(<Workspace />);
    const consume = setConsumer.mock.calls[0]![0] as (params: LaunchParams) => Promise<void>;
    (parseAppURLState as Mock).mockReturnValue({
      ds: "remote-file",
      dsParams: { url: "https://example.com/old.mcap" },
      time: { sec: 123, nsec: 0 },
    });
    await act(async () => {
      await consume({
        files: [],
        targetURL: protocolCallback("ds=remote-file&ds.url=https://example.com/old.mcap&time=123"),
      });
    });
    const handle = {
      kind: "file",
      getFile: vi.fn().mockResolvedValue(new File(["data"], "data.mcap")),
    } as unknown as FileSystemFileHandle;
    await act(async () => {
      await consume({ files: [handle], targetURL: "http://localhost/" });
    });
    pipeline = { ...pipeline, playerState: { ...pipeline.playerState, playerId: "file" } };
    rerender(<Workspace />);
    expect(seek).not.toHaveBeenCalled();
  });
});

describe("Workspace - fetchLayoutFromUrl", () => {
  const mockParseAndInstallLayout = vi.fn();
  const mockGetLayouts = vi.fn();
  const mockDeleteLayout = vi.fn();
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  const setupWorkspaceMocks = () => {
    (useMessagePipeline as Mock).mockImplementation(
      (selector: (ctx: typeof mockPipelineContext) => unknown) => selector(mockPipelineContext),
    );
    (useMessagePipelineGetter as Mock).mockReturnValue(() => mockPipelineContext);
    (useWorkspaceStore as Mock).mockImplementation(
      (selector: (store: typeof mockWorkspaceStore) => unknown) => selector(mockWorkspaceStore),
    );
    (useWorkspaceActions as Mock).mockReturnValue(mockWorkspaceActions);
    (usePlayerSelection as Mock).mockReturnValue({
      availableSources: [],
      selectSource: vi.fn().mockResolvedValue(true),
    });
    (useAlertCount as Mock).mockReturnValue({
      playerAlerts: [],
      sessionAlerts: [],
      alertCount: 0,
    });
    (useHandleFiles as Mock).mockReturnValue({ handleFiles: vi.fn() });
    (useAppConfigurationValue as Mock).mockReturnValue([false]);
    (useEvents as Mock).mockImplementation(
      (selector: (store: { eventsSupported: boolean; selectEvent: Mock }) => unknown) =>
        selector({ eventsSupported: false, selectEvent: vi.fn() }),
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLayouts.mockResolvedValue([]);
    mockDeleteLayout.mockResolvedValue(undefined);
    mockParseAndInstallLayout.mockResolvedValue({ id: "new-layout-id" });
    (useLayoutManager as Mock).mockReturnValue({
      getLayouts: mockGetLayouts,
      deleteLayout: mockDeleteLayout,
      saveNewLayout: vi.fn().mockResolvedValue({ id: "test-layout-id" }),
    });
    (useLayoutTransfer as Mock).mockReturnValue({
      parseAndInstallLayout: mockParseAndInstallLayout,
      importLayout: vi.fn(),
      exportLayout: vi.fn(),
    });
    setupWorkspaceMocks();
  });

  afterEach(() => {
    useAppLaunch.setState({ url: undefined, canSelect: undefined });
    vi.mocked(isPageReload).mockReturnValue(false);
    sessionStorage.clear();
  });

  it("does not install or delete layouts when an earlier download resolves after a new launch", async () => {
    const pending = Promise.withResolvers<{ ok: boolean; text: () => Promise<string> }>();
    const setConsumer = vi.fn();
    window.launchQueue = { setConsumer };
    global.fetch = vi.fn().mockReturnValue(pending.promise);
    (parseAppURLState as Mock).mockReturnValue({ layoutUrl: "https://example.com/old.json" });
    const view = render(
      <Workspace deepLinks={["http://localhost/?layoutUrl=https://example.com/old.json"]} />,
    );
    const consume = setConsumer.mock.calls[0]![0] as (params: LaunchParams) => Promise<void>;
    (parseAppURLState as Mock).mockReturnValue({
      ds: "remote-file",
      dsParams: { url: "https://example.com/new.mcap" },
    });
    await act(async () => {
      await consume({
        files: [],
        targetURL: `http://localhost/?protocol=${encodeURIComponent("web+digitalis://open?ds=remote-file&ds.url=https://example.com/new.mcap")}`,
      });
    });
    await act(async () => {
      pending.resolve({ ok: true, text: async () => "{}" });
      await pending.promise;
    });
    expect(mockParseAndInstallLayout).not.toHaveBeenCalled();
    expect(mockDeleteLayout).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
    view.unmount();
    delete window.launchQueue;
  });

  it.each([
    { allowed: false, applied: "neither" },
    { allowed: true, applied: "both" },
  ])("applies $applied of a guarded launch's source and layout", async ({ allowed }) => {
    const selectSource = vi.fn().mockResolvedValue(true);
    (usePlayerSelection as Mock).mockReturnValue({ availableSources: [], selectSource });
    global.fetch = vi.fn().mockResolvedValue({ ok: true, text: async () => "{}" });
    const view = render(<Workspace />);
    (parseAppURLState as Mock).mockReturnValue({
      ds: "remote-file",
      dsParams: { url: "https://example.com/example.mcap" },
      layoutUrl: "https://example.com/layout.json",
    });
    act(() => {
      useAppLaunch.setState({
        url: new URL("http://localhost/?launch=1"),
        canSelect: () => allowed,
      });
    });
    await act(async () => {});
    expect(selectSource).toHaveBeenCalledTimes(allowed ? 1 : 0);
    expect(global.fetch).toHaveBeenCalledTimes(allowed ? 1 : 0);
    view.unmount();
    useAppLaunch.setState({ url: undefined, canSelect: undefined });
  });

  it("should fetch and install layout from valid https URL", async () => {
    // Given
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: vi.fn().mockResolvedValue('{"configById":{}}'),
    });
    (parseAppURLState as Mock).mockReturnValue({
      layoutUrl: "https://example.com/my-layout.json",
    });

    // When
    render(
      <Workspace
        deepLinks={["https://app.example.com/?layoutUrl=https://example.com/my-layout.json"]}
      />,
    );

    // Then
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith("https://example.com/my-layout.json", {
        signal: expect.any(AbortSignal),
      });
    });
    await waitFor(() => {
      expect(mockParseAndInstallLayout).toHaveBeenCalledWith(
        expect.objectContaining({ name: "my-layout.json" }),
        "local",
        expect.any(AbortSignal),
        // Anyone can make a link: its user scripts need approval.
        { untrusted: true, from: "link" },
      );
    });
    await waitFor(() => {
      expect(JSON.parse(sessionStorage.getItem(SESSION_STORAGE_LAYOUT_LINK) ?? "null")).toEqual({
        url: "https://example.com/my-layout.json",
        id: "new-layout-id",
      });
    });
  });

  it("should delete only earlier link-installed copies after successful install", async () => {
    // Given an earlier link copy plus an own, an imported (untrusted) and a shared layout with the
    // same name
    mockGetLayouts.mockResolvedValue([
      {
        id: "old-id",
        name: "my-layout",
        permission: "CREATOR_WRITE",
        untrusted: true,
        from: "link",
      },
      { id: "own-id", name: "my-layout", permission: "CREATOR_WRITE" },
      { id: "imported-id", name: "my-layout", permission: "CREATOR_WRITE", untrusted: true },
      {
        id: "shared-id",
        name: "my-layout",
        permission: "ORG_WRITE",
        untrusted: true,
        from: "link",
      },
    ]);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: vi.fn().mockResolvedValue("{}"),
    });
    (parseAppURLState as Mock).mockReturnValue({
      layoutUrl: "https://example.com/my-layout.json",
    });

    // When
    render(
      <Workspace
        deepLinks={["https://app.example.com/?layoutUrl=https://example.com/my-layout.json"]}
      />,
    );

    // Then
    await waitFor(() => {
      expect(mockDeleteLayout).toHaveBeenCalledWith({ id: "old-id" });
    });
    expect(mockDeleteLayout).toHaveBeenCalledTimes(1);
  });

  it.each([
    { installed: "https://example.com/my-layout.json", isFetched: false },
    // e.g. the page was reloaded before this link's layout was here
    { installed: "https://example.org/my-layout.json", isFetched: true },
  ])(
    "keeps the link's layout, which may have edits, on a reload (installed: $installed)",
    async ({ installed, isFetched }) => {
      // Given
      mockGetLayouts.mockResolvedValue([
        { id: "edited-id", name: "my-layout", permission: "CREATOR_WRITE", from: "link" },
      ]);
      sessionStorage.setItem(
        SESSION_STORAGE_LAYOUT_LINK,
        JSON.stringify({ url: installed, id: "edited-id" })!,
      );
      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
      (parseAppURLState as Mock).mockReturnValue({
        layoutUrl: "https://example.com/my-layout.json",
      });
      vi.mocked(isPageReload).mockReturnValue(true);
      const setSelectedLayoutId = vi.fn();
      vi.mocked(useCurrentLayoutActions).mockReturnValue({
        setSelectedLayoutId,
      } as unknown as CurrentLayoutActions);

      // When
      render(
        <Workspace
          deepLinks={["https://app.example.com/?layoutUrl=https://example.com/my-layout.json"]}
        />,
      );
      await act(async () => {});

      // Then
      expect(global.fetch).toHaveBeenCalledTimes(isFetched ? 1 : 0);
      // Another tab may have selected a different one
      expect(setSelectedLayoutId.mock.calls).toEqual(isFetched ? [] : [["edited-id"]]);
      expect(mockWorkspaceActions.dialogActions.dataSource.close).toHaveBeenCalledTimes(
        isFetched ? 0 : 1,
      );
      expect(mockDeleteLayout).not.toHaveBeenCalled();
    },
  );

  it("downloads a layout again when it is opened after a reload without its link", async () => {
    // Given
    mockGetLayouts.mockResolvedValue([
      { id: "edited-id", name: "my-layout", permission: "CREATOR_WRITE", from: "link" },
    ]);
    sessionStorage.setItem(
      SESSION_STORAGE_LAYOUT_LINK,
      JSON.stringify({ url: "https://example.com/my-layout.json", id: "edited-id" })!,
    );
    global.fetch = vi.fn().mockResolvedValue({ ok: true, text: async () => "{}" });
    (parseAppURLState as Mock).mockReturnValue({});
    vi.mocked(isPageReload).mockReturnValue(true);
    const view = render(<Workspace deepLinks={["https://app.example.com/"]} />);
    await act(async () => {});

    // When
    (parseAppURLState as Mock).mockReturnValue({
      layoutUrl: "https://example.com/my-layout.json",
    });
    await act(async () => {
      useAppLaunch.setState({
        url: new URL("https://app.example.com/?layoutUrl=https://example.com/my-layout.json"),
        canSelect: undefined,
      });
    });

    // Then
    expect(mockParseAndInstallLayout).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it("tries a link again on a reload when opening it anew did not finish", async () => {
    // Given
    sessionStorage.setItem(
      SESSION_STORAGE_LAYOUT_LINK,
      JSON.stringify({ url: "https://example.com/my-layout.json", id: "edited-id" })!,
    );
    global.fetch = vi.fn().mockReturnValue(new Promise(() => {}));
    (parseAppURLState as Mock).mockReturnValue({
      layoutUrl: "https://example.com/my-layout.json",
    });

    // When
    render(
      <Workspace
        deepLinks={["https://app.example.com/?layoutUrl=https://example.com/my-layout.json"]}
      />,
    );

    // Then
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
    expect(sessionStorage.getItem(SESSION_STORAGE_LAYOUT_LINK)).toBeNull();
  });

  it("keeps a sample from replacing the layout of a link", () => {
    // Given
    const selectSource = vi.fn().mockResolvedValue(true);
    (usePlayerSelection as Mock).mockReturnValue({ availableSources: [], selectSource });
    global.fetch = vi.fn().mockReturnValue(new Promise(() => {}));
    (parseAppURLState as Mock).mockReturnValue({
      ds: "sample-demo",
      layoutUrl: "https://example.com/my-layout.json",
    });

    // When
    render(<Workspace deepLinks={["https://app.example.com/?ds=sample-demo"]} />);

    // Then
    expect(selectSource).toHaveBeenCalledWith(
      "sample-demo",
      expect.objectContaining({ keepLayout: true }),
    );
  });

  it("keeps the address's link when a launch inside the app brings another layout", async () => {
    // Given
    const link = JSON.stringify({ url: "https://example.com/my-layout.json", id: "link-id" })!;
    sessionStorage.setItem(SESSION_STORAGE_LAYOUT_LINK, link);
    global.fetch = vi.fn().mockResolvedValue({ ok: true, text: async () => "{}" });
    (parseAppURLState as Mock).mockReturnValue(undefined);
    const view = render(<Workspace />);

    // When
    (parseAppURLState as Mock).mockReturnValue({ layoutUrl: "https://example.com/catalog.json" });
    await act(async () => {
      useAppLaunch.setState({
        url: new URL("https://app.example.com/?layoutUrl=https://example.com/catalog.json"),
        canSelect: undefined,
      });
    });

    // Then
    expect(mockParseAndInstallLayout).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(SESSION_STORAGE_LAYOUT_LINK)).toBe(link);
    view.unmount();
  });

  it("should not delete existing layouts if parseAndInstallLayout returns undefined", async () => {
    // Given
    mockGetLayouts.mockResolvedValue([
      {
        id: "old-id",
        name: "my-layout",
        permission: "CREATOR_WRITE",
        untrusted: true,
        from: "link",
      },
    ]);
    mockParseAndInstallLayout.mockResolvedValue(undefined);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: vi.fn().mockResolvedValue("{}"),
    });
    (parseAppURLState as Mock).mockReturnValue({
      layoutUrl: "https://example.com/my-layout.json",
    });

    // When
    render(
      <Workspace
        deepLinks={["https://app.example.com/?layoutUrl=https://example.com/my-layout.json"]}
      />,
    );

    // Then
    await waitFor(() => {
      expect(mockParseAndInstallLayout).toHaveBeenCalled();
    });
    expect(mockDeleteLayout).not.toHaveBeenCalled();
  });

  it("should show error toast for non-http(s) URL", async () => {
    // Given
    (parseAppURLState as Mock).mockReturnValue({
      layoutUrl: "file:///local/layout.json",
    });

    // When
    render(
      <Workspace deepLinks={["https://app.example.com/?layoutUrl=file:///local/layout.json"]} />,
    );

    // Then
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith("Layout URL must use http or https protocol", {
        variant: "error",
      });
    });
  });

  it("should show error toast on HTTP error response", async () => {
    // Given
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    (parseAppURLState as Mock).mockReturnValue({
      layoutUrl: "https://example.com/layout.json",
    });

    // When
    render(
      <Workspace
        deepLinks={["https://app.example.com/?layoutUrl=https://example.com/layout.json"]}
      />,
    );

    // Then
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith("Failed to load layout (HTTP 404)", {
        variant: "error",
      });
    });
  });

  it("should show error toast on network error", async () => {
    // Given
    global.fetch = vi.fn().mockRejectedValue(new Error("Network error"));
    (parseAppURLState as Mock).mockReturnValue({
      layoutUrl: "https://example.com/layout.json",
    });

    // When
    render(
      <Workspace
        deepLinks={["https://app.example.com/?layoutUrl=https://example.com/layout.json"]}
      />,
    );

    // Then
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith("Failed to load layout from URL", {
        variant: "error",
      });
    });
  });

  it("installs a share link's layout as untrusted and keeps it over a sample's", async () => {
    const selectSource = vi.fn().mockResolvedValue(true);
    (usePlayerSelection as Mock).mockReturnValue({ availableSources: [], selectSource });
    (parseAppURLState as Mock).mockReturnValue({ ds: "sample-demo" });
    const encoded = await encodeSharedLayout({ configById: {}, layout: "Plot!1" });

    // The fragment comes with the launch link, not the page URL.
    render(<Workspace deepLinks={[`http://localhost/?ds=sample-demo#layout=${encoded}`]} />);

    await waitFor(() => {
      expect(mockParseAndInstallLayout).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Shared layout.json" }),
        "local",
        expect.any(AbortSignal),
        { untrusted: true, from: "link" },
      );
    });
    await waitFor(() => {
      expect(selectSource).toHaveBeenCalledWith(
        "sample-demo",
        expect.objectContaining({ keepLayout: true }),
      );
    });
  });

  it("replaces the layout from an earlier share link", async () => {
    mockGetLayouts.mockResolvedValue([
      {
        id: "old-id",
        name: "Shared layout",
        permission: "CREATOR_WRITE",
        untrusted: true,
        from: "link",
      },
    ]);
    const encoded = await encodeSharedLayout({ configById: {} });

    render(<Workspace deepLinks={[`http://localhost/#layout=${encoded}`]} />);

    await waitFor(() => {
      expect(mockDeleteLayout).toHaveBeenCalledWith({ id: "old-id" });
    });
    expect(mockDeleteLayout).toHaveBeenCalledTimes(1);
  });

  it("only keeps the link's layout for the launch that installed it", async () => {
    const selectSource = vi.fn().mockResolvedValue(true);
    (usePlayerSelection as Mock).mockReturnValue({ availableSources: [], selectSource });
    const setConsumer = vi.fn();
    window.launchQueue = { setConsumer };
    (parseAppURLState as Mock).mockReturnValue({ ds: "sample-demo" });
    // The linked layout is invalid, so the import fails.
    mockParseAndInstallLayout.mockResolvedValue(undefined);
    const encoded = await encodeSharedLayout({ configById: {} });

    const view = render(
      <Workspace deepLinks={[`http://localhost/?ds=sample-demo#layout=${encoded}`]} />,
    );
    await waitFor(() => {
      expect(selectSource).toHaveBeenCalledTimes(1);
    });
    expect(selectSource.mock.calls[0]![1]).not.toHaveProperty("keepLayout");

    // A later, unrelated launch shows the sample's own layout.
    mockParseAndInstallLayout.mockResolvedValue({ id: "new-layout-id" });
    const consume = setConsumer.mock.calls[0]![0] as (params: LaunchParams) => Promise<void>;
    (parseAppURLState as Mock).mockReturnValue({ ds: "sample-other" });
    await act(async () => {
      await consume({
        files: [],
        targetURL: `http://localhost/?protocol=${encodeURIComponent("web+digitalis://open?ds=sample-other")}`,
      });
    });
    await waitFor(() => {
      expect(selectSource).toHaveBeenCalledTimes(2);
    });
    expect(selectSource.mock.calls[1]![1]).not.toHaveProperty("keepLayout");
    view.unmount();
    delete window.launchQueue;
  });

  it("should not fetch layout when layoutUrl is absent from URL state", () => {
    // Given
    global.fetch = vi.fn();
    (parseAppURLState as Mock).mockReturnValue({
      ds: "remote-file",
      dsParams: { url: "https://example.com/file.mcap" },
    });

    // When
    render(<Workspace deepLinks={["https://app.example.com/?ds=remote-file"]} />);

    // Then
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("should show error toast for malformed URL that cannot be parsed", async () => {
    // Given
    (parseAppURLState as Mock).mockReturnValue({
      layoutUrl: "not a valid url ://",
    });

    // When
    render(<Workspace deepLinks={["https://app.example.com/?layoutUrl=not+a+valid+url"]} />);

    // Then
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith("Invalid layout URL", { variant: "error" });
    });
  });
});
