/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ShareError, recordClip } from "@digitalis/suite-base/components/AgentChat/capturePanel";
import { RecordVideoButton } from "@digitalis/suite-base/components/AppBar/RecordVideoButton";
import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import PanelCatalogContext from "@digitalis/suite-base/context/PanelCatalogContext";
import { initI18n } from "@digitalis/suite-base/i18n";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import RecordVideoDialog from "./RecordVideoDialog";
import { useRecordVideo } from "./useRecordVideo";

vi.mock("@digitalis/suite-base/components/AgentChat/capturePanel", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  recordClip: vi.fn(),
}));

const PANELS = ["Image!a", "Plot!b", "Plot!c", "Map!d", "Log!e"];

function renderApp({ isPlaying = false, currentS = 1 } = {}) {
  const startPlayback = vi.fn();
  const pausePlayback = vi.fn();
  const seekPlayback = vi.fn();
  render(
    <ThemeProvider isDark>
      <MockMessagePipelineProvider
        activeData={{ isPlaying }}
        startTime={{ sec: 0, nsec: 0 }}
        currentTime={{ sec: currentS, nsec: 0 }}
        endTime={{ sec: 10, nsec: 0 }}
        startPlayback={startPlayback}
        pausePlayback={pausePlayback}
        seekPlayback={seekPlayback}
      >
        <PanelCatalogContext.Provider
          value={{ getPanels: () => [], getPanelByType: () => undefined }}
        >
          <MockCurrentLayoutProvider
            initialState={{
              layout: { panels: ["Tab!t"] },
              configById: {
                "Image!a": { foxglovePanelTitle: "Front" },
                "Tab!t": {
                  activeTabIdx: 0,
                  tabs: [
                    {
                      title: "Shown",
                      layout: {
                        direction: "row",
                        children: [...PANELS, "Indicator!behind"].map((id) => ({ panels: [id] })),
                      },
                    },
                    { title: "Hidden", layout: { panels: ["Gauge!hidden"] } },
                  ],
                },
              },
            }}
          >
            <div data-testid="workspace-panels">
              <div data-panel-id="Tab!t">
                {PANELS.map((id) => (
                  <div key={id} data-panel-id={id} />
                ))}
                {/* In a narrow window, a panel with alerts runs behind the shown one. */}
                <div data-panel-id="Indicator!behind" style={{ display: "none" }} />
                {/* A tab that isn't shown stays in the page. */}
                <div data-panel-id="Gauge!hidden" />
              </div>
            </div>
            <RecordVideoButton disabled={false} />
            <RecordVideoDialog />
          </MockCurrentLayoutProvider>
        </PanelCatalogContext.Provider>
      </MockMessagePipelineProvider>
    </ThemeProvider>,
  );
  return { startPlayback, pausePlayback, seekPlayback };
}

/** A recording that runs until its `finish` signal, as "Until I stop" does. */
function recordUntilFinish() {
  vi.mocked(recordClip).mockImplementation(async (_request, { onStart, finish }) => {
    onStart();
    await new Promise((resolve) => {
      finish!.addEventListener("abort", resolve);
    });
    return new Blob(["video"], { type: "video/mp4" });
  });
}

describe("RecordVideoDialog", () => {
  beforeAll(async () => {
    await initI18n();
  });
  beforeEach(() => {
    // What browsers that can record have, and jsdom hasn't
    vi.stubGlobal("CropTarget", {});
    vi.stubGlobal("MediaRecorder", {});
    Element.prototype.checkVisibility = function () {
      return getComputedStyle(this).display !== "none";
    };
    vi.mocked(recordClip).mockReset();
    globalThis.URL.createObjectURL = vi.fn(() => "blob:video");
    globalThis.URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    act(() => {
      useRecordVideo.setState({ state: { phase: "closed" } });
    });
    vi.unstubAllGlobals();
  });

  it("isn't offered where the browser can't record", () => {
    vi.unstubAllGlobals();
    renderApp();
    expect(screen.queryByTestId("record-video-button")).toBeNull();
  });

  it("records the layout, stops from the same button and offers the video", async () => {
    recordUntilFinish();
    const user = userEvent.setup();
    const { startPlayback, pausePlayback, seekPlayback } = renderApp();

    await user.click(screen.getByRole("button", { name: "Record video" }));
    await user.click(screen.getByRole("button", { name: "Until I stop" }));
    await user.click(screen.getByRole("button", { name: "Record" }));

    expect(recordClip).toHaveBeenCalledWith(
      "layout",
      expect.objectContaining({ durationMs: undefined }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(startPlayback).toHaveBeenCalledOnce();
    expect(seekPlayback).not.toHaveBeenCalled();
    expect(pausePlayback).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Stop recording and keep the video" }));
    await screen.findByRole("button", { name: "Download video" });
    expect(pausePlayback).toHaveBeenCalledOnce();

    // A stray click beside the dialog keeps the video.
    await user.click(document.querySelector(".ui-Backdrop")!);
    expect(screen.getByRole("button", { name: "Download video" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("records chosen panels in layout order, no more than fit", async () => {
    vi.mocked(recordClip).mockResolvedValue(new Blob());
    const user = userEvent.setup();
    renderApp();
    await user.click(screen.getByRole("button", { name: "Record video" }));
    // The panels of the Tab panel's shown tab stand in for it.
    expect(screen.getAllByRole("checkbox")).toHaveLength(PANELS.length);
    await user.click(screen.getByRole("button", { name: "4:3" }));
    // The first panel starts checked.
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Front" }).checked).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "Map" }));
    await user.click(screen.getByRole("checkbox", { name: "Plot (2)" }));
    // 4:3 fits three.
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Log" }).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "5 s" }));
    await user.click(screen.getByRole("button", { name: "Record" }));

    expect(recordClip).toHaveBeenCalledWith(
      { format: "4:3", arrangement: "horizontal", panelIds: ["Image!a", "Plot!c", "Map!d"] },
      expect.objectContaining({ durationMs: 5000 }),
    );
  });

  it("leaves running playback alone", async () => {
    recordUntilFinish();
    const { startPlayback, pausePlayback } = renderApp({ isPlaying: true });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Record video" }));
    await user.click(screen.getByRole("button", { name: "Record" }));
    await user.click(screen.getByRole("button", { name: "Stop recording and keep the video" }));
    await screen.findByRole("button", { name: "Download video" });
    expect(startPlayback).not.toHaveBeenCalled();
    expect(pausePlayback).not.toHaveBeenCalled();
  });

  it("starts over when the recording is at its end", async () => {
    recordUntilFinish();
    const { startPlayback, seekPlayback } = renderApp({ currentS: 10 });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Record video" }));
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(seekPlayback).toHaveBeenCalledWith({ sec: 0, nsec: 0 });
    expect(startPlayback).toHaveBeenCalledOnce();
  });

  it("returns to the setup with the reason when the tab isn't shared", async () => {
    vi.mocked(recordClip).mockRejectedValue(new ShareError("notShared", "not shared"));
    const { startPlayback, pausePlayback } = renderApp();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Record video" }));
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Nothing was recorded, because the tab wasn't shared.",
    );
    expect(startPlayback).not.toHaveBeenCalled();
    expect(pausePlayback).not.toHaveBeenCalled();
  });
});
