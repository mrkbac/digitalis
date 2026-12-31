/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { PANEL_ROOT_CLASS_NAME } from "@digitalis/suite-base/components/PanelRoot";
import {
  panelMenuItems,
  type PanelMenuItem,
} from "@digitalis/suite-base/components/PanelToolbar/panelMenuItems";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { RendererOverlay } from "./RendererOverlay";
import { IMAGE_BUTTONS } from "./buttons";

let mockLastHoverTooltipProps: any = undefined;
let mockHoverTooltipRenders = 0;

vi.mock("./Interactions/HoverTooltip", () => {
  return {
    __esModule: true,
    HoverTooltip: (props: any) => {
      mockLastHoverTooltipProps = props;
      mockHoverTooltipRenders++;
      return undefined;
    },
  };
});

vi.mock("./Interactions", () => {
  return {
    __esModule: true,
    InteractionContextMenu: () => undefined,
    // The panel's toolbar buttons are passed to Interactions, which shows them below its own
    Interactions: ({ toolbarItems }: { toolbarItems?: React.ReactNode }) => <>{toolbarItems}</>,
  };
});

vi.mock("@digitalis/suite-base/hooks/usePanelMousePresence", () => {
  return {
    __esModule: true,
    usePanelMousePresence: () => true,
  };
});

vi.mock("@digitalis/suite-base/panels/ThreeDeeRender/HUD", () => {
  return {
    __esModule: true,
    HUD: () => undefined,
  };
});

const mockFramePicking = { current: false };
// Covered by FrameMeasureOverlay.test.tsx; needs a renderer with layout variables and a TF tree
vi.mock("./FrameMeasureOverlay", () => {
  return {
    __esModule: true,
    FrameMeasureOverlay: (props: { picking: boolean }) => {
      mockFramePicking.current = props.picking;
      return undefined;
    },
  };
});

vi.mock("./MeasurePanel", () => {
  return {
    __esModule: true,
    MeasurePanel: () => undefined,
  };
});

// Covered by PixelReadout.test.tsx; needs a renderer with input and an image
vi.mock("./PixelReadout", () => {
  return {
    __esModule: true,
    PixelReadout: ({ pixel }: { pixel: { x: number; y: number } }) => (
      <div data-testid="readout">{`${pixel.x},${pixel.y}`}</div>
    ),
  };
});

vi.mock("./Stats", () => {
  return {
    __esModule: true,
    Stats: () => undefined,
  };
});

const mockRendererEventCallbacks = new Map<string, (...args: any[]) => void>();
const mockRenderer = {
  setPickingEnabled: vi.fn(),
  zoomToData: vi.fn(),
  setSelectedRenderable: vi.fn(),
  canResetView: vi.fn(() => false),
  getMenuItems: vi.fn((): PanelMenuItem[] => []),
  getImageMode: vi.fn((): unknown => undefined),
  fixedFrameId: undefined,
};

vi.mock("./RendererContext", () => {
  return {
    __esModule: true,
    useRenderer: () => mockRenderer,
    useRendererEvent: (eventName: string, cb: (...args: any[]) => void) => {
      mockRendererEventCallbacks.set(eventName, cb);
    },
  };
});

describe("<RendererOverlay /> hover wiring", () => {
  beforeEach(() => {
    mockRendererEventCallbacks.clear();
    mockLastHoverTooltipProps = undefined;
    vi.clearAllMocks();
  });

  function renderOverlay(canvas: HTMLCanvasElement | null) {
    return render(
      <ThemeProvider isDark={false}>
        <RendererOverlay
          addPanel={vi.fn() as any}
          canPublish={false}
          canvas={canvas}
          enableStats={false}
          hoverInspector
          interfaceMode="3d"
          measureActive={false}
          onChangePublishClickType={vi.fn()}
          onClickMeasure={vi.fn()}
          onClickPublish={vi.fn()}
          onShowTopicSettings={vi.fn()}
          onTogglePerspective={vi.fn()}
          perspective={false}
          publishActive={false}
          publishClickType="point"
          timezone={undefined}
        />
      </ThemeProvider>,
    );
  }

  it("does not re-render when the panel re-renders with the same props", () => {
    // Given
    const props = {
      addPanel: vi.fn() as any,
      canPublish: false,
      canvas: document.createElement("canvas"),
      enableStats: false,
      hoverInspector: true,
      interfaceMode: "3d" as const,
      measureActive: false,
      onChangePublishClickType: vi.fn(),
      onClickMeasure: vi.fn(),
      onClickPublish: vi.fn(),
      onShowTopicSettings: vi.fn(),
      onTogglePerspective: vi.fn(),
      perspective: false,
      publishActive: false,
      publishClickType: "point" as const,
      timezone: undefined,
    };
    const ui = (frame: number) => (
      <ThemeProvider isDark={false}>
        <div data-frame={frame}>
          <RendererOverlay {...props} />
        </div>
      </ThemeProvider>
    );
    const { rerender } = render(ui(0));
    const rendersBefore = mockHoverTooltipRenders;

    // When: the panel renders its next frames
    rerender(ui(1));
    rerender(ui(2));

    // Then
    expect(mockHoverTooltipRenders).toBe(rendersBefore);
  });

  it("shows the publish button once the renderer has a fixed frame", () => {
    // Given: a publishable connection before any transform arrived
    const { queryByTestId } = render(
      <ThemeProvider isDark={false}>
        <RendererOverlay
          addPanel={vi.fn() as any}
          canPublish
          canvas={document.createElement("canvas")}
          enableStats={false}
          hoverInspector
          interfaceMode="3d"
          measureActive={false}
          onChangePublishClickType={vi.fn()}
          onClickMeasure={vi.fn()}
          onClickPublish={vi.fn()}
          onShowTopicSettings={vi.fn()}
          onTogglePerspective={vi.fn()}
          perspective={false}
          publishActive={false}
          publishClickType="point"
          timezone={undefined}
        />
      </ThemeProvider>,
    );
    expect(queryByTestId("publish-button")).toBeNull();

    // When: a frame ends with a fixed frame
    act(() => {
      mockRendererEventCallbacks.get("endFrame")!(0n, { ...mockRenderer, fixedFrameId: "map" });
    });

    // Then
    expect(queryByTestId("publish-button")).not.toBeNull();
  });

  it("zooms to data from the 3D toolbar", () => {
    renderOverlay(document.createElement("canvas"));
    fireEvent.click(document.querySelector('[aria-label="Zoom to data"]')!);
    expect(mockRenderer.zoomToData).toHaveBeenCalledOnce();
  });

  it("maps hovered selections into HoverTooltip entities and absolute client position", async () => {
    const canvas = document.createElement("canvas");
    canvas.getBoundingClientRect = vi.fn(() => ({
      left: 100,
      top: 200,
      right: 500,
      bottom: 600,
      width: 400,
      height: 400,
      x: 100,
      y: 200,
      toJSON: () => "",
    }));

    renderOverlay(canvas);

    const cb = mockRendererEventCallbacks.get("renderableHovered");
    expect(cb).toBeDefined();
    const hoverMovedCb = mockRendererEventCallbacks.get("hoverMoved");
    expect(hoverMovedCb).toBeDefined();

    const details = {
      metadata: [
        { key: "m1", value: "mv1" },
        { key: 123, value: true },
      ],
      id: 42,
      frame_id: "map",
      enabled: false,
      nested: { a: 1 },
    };

    const renderable = {
      topic: "/my_topic",
      name: "my_entity on /my_topic",
      userData: { entityId: "my_entity" },
      details: vi.fn(() => details),
      instanceDetails: vi.fn(),
      objectDetails: vi.fn(),
      loadDetails: vi.fn(),
    };

    act(() => {
      hoverMovedCb?.({ x: 10, y: 20 } as any);
      cb?.(
        [
          {
            renderable,
            instanceIndex: undefined,
          },
        ] as any,
        { x: 10, y: 20 } as any,
      );
    });

    await waitFor(() => {
      expect(mockLastHoverTooltipProps).toBeDefined();
      expect(mockLastHoverTooltipProps.position).toEqual({ clientX: 110, clientY: 220 });
      expect(mockLastHoverTooltipProps.entities).toHaveLength(1);
    });

    const entity = mockLastHoverTooltipProps.entities[0];
    expect(entity.topic).toBe("/my_topic");
    expect(entity.entityId).toBe("my_entity");

    // metadata[] is included and coerced to strings
    expect(entity.rows).toEqual([
      { key: "m1", value: "mv1" },
      { key: "123", value: "true" },
      { key: "id", value: 42 },
      { key: "frame_id", value: "map" },
      { key: "enabled", value: "false" },
      { key: "nested.a", value: 1 },
    ]);
  });

  it("uses instanceDetails when instanceIndex is provided", async () => {
    const canvas = document.createElement("canvas");
    canvas.getBoundingClientRect = vi.fn(() => ({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => "",
    }));

    renderOverlay(canvas);

    const cb = mockRendererEventCallbacks.get("renderableHovered");
    expect(cb).toBeDefined();

    const renderable = {
      topic: "/t",
      name: "n",
      userData: { entityId: "n" },
      details: vi.fn(() => ({ metadata: [{ key: "wrong", value: "wrong" }] })),
      loadDetails: vi.fn(),
      instanceDetails: vi.fn(() => ({ metadata: [{ key: "ok", value: "yes" }], id: 9 })),
    };

    act(() => {
      cb?.(
        [
          {
            renderable,
            instanceIndex: 3,
          },
        ] as any,
        { x: 1, y: 2 } as any,
      );
    });

    await waitFor(() => {
      expect(mockLastHoverTooltipProps.entities).toHaveLength(1);
    });

    expect(renderable.instanceDetails).toHaveBeenCalledWith(3);
    expect(renderable.details).not.toHaveBeenCalled();

    const entity = mockLastHoverTooltipProps.entities[0];
    expect(entity.rows).toEqual([
      { key: "ok", value: "yes" },
      { key: "id", value: 9 },
    ]);
  });

  it("stays over gaps between points, but not for long, nor once hovering ended", () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    renderOverlay(document.createElement("canvas"));
    const point = {
      renderable: {
        topic: "/t",
        name: "t",
        userData: {},
        details: () => ({}),
        instanceDetails: () => ({ x: 1 }),
        loadDetails: vi.fn(),
      },
      instanceIndex: 0,
    };
    const ground = {
      renderable: { ...point.renderable, topic: undefined },
      instanceIndex: undefined,
    };
    const hover = (...selections: unknown[]) => {
      act(() => {
        mockRendererEventCallbacks.get("renderableHovered")!(selections);
      });
    };
    const wait = (ms: number) => {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    };
    const shown = () => mockLastHoverTooltipProps.entities.length as number;

    hover(point);
    for (let i = 0; i < 5; i++) {
      hover();
      wait(100);
      hover(ground);
      wait(100);
      expect(shown()).toBe(1);
      hover(point);
    }
    // More empty picks don't keep it
    for (let i = 0; i < 4; i++) {
      hover();
      wait(100);
    }
    expect(shown()).toBe(0);

    hover(point);
    act(() => {
      mockRendererEventCallbacks.get("hoverEnded")!();
    });
    expect(shown()).toBe(0);
  });

  it("reads missing values once the cursor stays on a scan, but not while passing over it", async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    renderOverlay(document.createElement("canvas"));
    const scan = (name: string) => {
      let intensity: number | undefined;
      return {
        topic: "/t",
        name,
        userData: {},
        details: () => ({}),
        instanceDetails: () => ({ intensity }),
        loadDetails: vi.fn(async () => {
          intensity = 5;
          return true;
        }),
      };
    };
    const [passed, stayed] = [scan("a"), scan("b")];
    const seeThrough = { ...scan("box"), loadDetails: vi.fn() };
    const hover = (renderable: unknown, instanceIndex: number) => {
      act(() => {
        mockRendererEventCallbacks.get("renderableHovered")!([
          { renderable: seeThrough, instanceIndex },
          { renderable, instanceIndex },
        ]);
      });
    };
    hover(passed, 0);
    hover(stayed, 0);
    hover(stayed, 1);
    expect(mockLastHoverTooltipProps.entities[1].rows).toEqual([
      { key: "intensity", value: undefined },
    ]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(passed.loadDetails).not.toHaveBeenCalled();
    expect(stayed.loadDetails).toHaveBeenCalledTimes(1);
    expect(mockLastHoverTooltipProps.entities[1].rows).toEqual([{ key: "intensity", value: 5 }]);
  });

  it("clears hovered entities when selections are empty", async () => {
    const canvas = document.createElement("canvas");
    canvas.getBoundingClientRect = vi.fn(() => ({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => "",
    }));

    renderOverlay(canvas);

    const cb = mockRendererEventCallbacks.get("renderableHovered");
    expect(cb).toBeDefined();

    act(() => {
      cb?.([] as any, { x: 0, y: 0 } as any);
    });

    await waitFor(() => {
      expect(mockLastHoverTooltipProps.entities).toEqual([]);
    });
  });

  it("renders nothing for cursor moves until an object is hovered, then follows the cursor", () => {
    const canvas = document.createElement("canvas");
    canvas.getBoundingClientRect = vi.fn(() => ({ left: 100, top: 200 }) as DOMRect);
    renderOverlay(canvas);
    const hoverMoved = mockRendererEventCallbacks.get("hoverMoved")!;
    const hovered = mockRendererEventCallbacks.get("renderableHovered")!;
    const rendersBefore = mockHoverTooltipRenders;

    // When: the cursor moves over empty space, and the throttled pick finds nothing
    act(() => {
      hoverMoved({ x: 1, y: 1 });
      hoverMoved({ x: 2, y: 2 });
      hovered([], { x: 2, y: 2 });
    });
    // Then: nothing re-renders
    expect(mockHoverTooltipRenders).toBe(rendersBefore);

    // When: an object is picked, then the cursor keeps moving
    const renderable = {
      topic: "/t",
      name: "n",
      userData: {},
      details: () => ({ id: 1 }),
      instanceDetails: vi.fn(),
      objectDetails: vi.fn(),
      loadDetails: vi.fn(),
    };
    act(() => {
      hoverMoved({ x: 3, y: 3 });
      hovered([{ renderable, instanceIndex: undefined }], { x: 3, y: 3 });
    });
    expect(mockLastHoverTooltipProps.position).toEqual({ clientX: 103, clientY: 203 });
    act(() => {
      mockRendererEventCallbacks.get("hoverMoved")!({ x: 4, y: 5 });
    });
    // Then: the tooltip gets the latest cursor position
    expect(mockLastHoverTooltipProps.position).toEqual({ clientX: 104, clientY: 205 });
  });

  it("does not create tooltip entries for selections with no topic and no metadata", async () => {
    const canvas = document.createElement("canvas");
    canvas.getBoundingClientRect = vi.fn(() => ({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => "",
    }));

    renderOverlay(canvas);

    const cb = mockRendererEventCallbacks.get("renderableHovered");
    expect(cb).toBeDefined();

    const renderable = {
      topic: undefined,
      name: "af949d5a-8243-4e53-8b39-dfb05aac50ba",
      userData: {},
      details: vi.fn(() => undefined),
      instanceDetails: vi.fn(() => undefined),
      loadDetails: vi.fn(),
    };

    act(() => {
      cb?.(
        [
          {
            renderable,
            instanceIndex: undefined,
          },
        ] as any,
        { x: 10, y: 20 } as any,
      );
    });

    await waitFor(() => {
      expect(mockLastHoverTooltipProps).toBeDefined();
      expect(mockLastHoverTooltipProps.entities).toEqual([]);
    });
  });
});

describe("<RendererOverlay /> image actions in the More menu", () => {
  function renderOverlay(interfaceMode: "3d" | "image") {
    const panel = document.createElement("div");
    panel.dataset.panelId = "image-panel";
    panel.className = PANEL_ROOT_CLASS_NAME;
    const canvas = panel.appendChild(document.createElement("canvas"));
    document.body.append(panel);
    onTestFinished(() => {
      panel.remove();
    });
    const view = render(
      <ThemeProvider isDark={false}>
        <RendererOverlay
          addPanel={vi.fn() as any}
          canPublish={false}
          canvas={canvas}
          enableStats={false}
          hoverInspector
          interfaceMode={interfaceMode}
          measureActive={false}
          onChangePublishClickType={vi.fn()}
          onClickMeasure={vi.fn()}
          onClickPublish={vi.fn()}
          onShowTopicSettings={vi.fn()}
          onTogglePerspective={vi.fn()}
          perspective={false}
          publishActive={false}
          publishClickType="point"
          timezone={undefined}
        />
      </ThemeProvider>,
      { container: panel.appendChild(document.createElement("div")) },
    );
    return { ...view, canvas };
  }

  it("lists copy and download in image mode, disabled like the context menu", () => {
    // Given an image that can be copied but not downloaded
    const copy = vi.fn();
    mockRenderer.getMenuItems.mockReturnValue([
      { button: IMAGE_BUTTONS.copyImage, onClick: copy },
      { button: IMAGE_BUTTONS.download, onClick: vi.fn(), disabled: true },
    ]);

    // When the panel's More menu asks for its items
    renderOverlay("image");
    const items = panelMenuItems("image-panel");

    // Then both are listed and act on the image
    expect(items.map(({ button, disabled }) => [button.id, disabled ?? false])).toEqual([
      ["imageCopyImage", false],
      ["imageDownload", true],
    ]);
    items[0]!.onClick();
    expect(copy).toHaveBeenCalledTimes(1);
  });

  it("reads a pixel only when asked in the menu of that pixel", () => {
    // Given an image that covers the left half of the canvas
    const pixelAt = vi.fn(({ x, y }: { x: number; y: number }) =>
      x < 50 ? { topic: "/image", width: 100, height: 100, x, y } : undefined,
    );
    mockRenderer.getImageMode.mockReturnValue({ pixelAt });
    const { canvas } = renderOverlay("image");
    const openMenu = (clientX: number) => {
      fireEvent.mouseDown(canvas, { button: 2, clientX, clientY: 20 });
      fireEvent.mouseUp(canvas, { button: 2, clientX, clientY: 20 });
    };

    // Then moving over the image and clicking it read nothing
    fireEvent.pointerMove(canvas, { clientX: 10, clientY: 20 });
    fireEvent.click(canvas, { clientX: 10, clientY: 20 });
    expect(screen.queryByTestId("readout")).toBeNull();

    // And the menu offers it on the image only
    openMenu(80);
    expect(screen.queryByRole("menuitem", { name: "Read this pixel" })).toBeNull();
    openMenu(10);
    fireEvent.click(screen.getByRole("menuitem", { name: "Read this pixel" }));
    expect(screen.queryByTestId("readout")).toHaveTextContent("10,20");
  });

  it("lists nothing in 3d mode", () => {
    mockRenderer.getMenuItems.mockReturnValue([
      { button: IMAGE_BUTTONS.copyImage, onClick: vi.fn() },
    ]);
    renderOverlay("3d");
    expect(panelMenuItems("image-panel")).toEqual([]);
  });

  it("offers reset view in image mode only while there is something to reset", () => {
    const { getByTestId } = renderOverlay("image");
    expect(getByTestId("reset-view")).toBeDisabled();
  });
});

describe("<RendererOverlay /> frame picking", () => {
  function renderOverlay(props: { measureActive: boolean; publishActive: boolean }) {
    const onClickMeasure = vi.fn();
    const onClickPublish = vi.fn();
    const element = (active: typeof props) => (
      <ThemeProvider isDark={false}>
        <RendererOverlay
          addPanel={vi.fn() as any}
          canPublish
          canvas={null}
          enableStats={false}
          hoverInspector
          interfaceMode="3d"
          measureActive={active.measureActive}
          onChangePublishClickType={vi.fn()}
          onClickMeasure={onClickMeasure}
          onClickPublish={onClickPublish}
          onShowTopicSettings={vi.fn()}
          onTogglePerspective={vi.fn()}
          perspective={false}
          publishActive={active.publishActive}
          publishClickType="point"
          timezone={undefined}
        />
      </ThemeProvider>
    );
    const result = render(element(props));
    return { ...result, element, onClickMeasure, onClickPublish };
  }

  it.each([
    { measureActive: true, publishActive: false },
    { measureActive: false, publishActive: true },
  ])("stops the other click tool when frame picking starts (%o)", (active) => {
    const { getByTestId, rerender, element, onClickMeasure, onClickPublish } =
      renderOverlay(active);
    fireEvent.click(getByTestId("measure-frames-button"));
    expect(onClickMeasure).toHaveBeenCalledTimes(active.measureActive ? 1 : 0);
    expect(onClickPublish).toHaveBeenCalledTimes(active.publishActive ? 1 : 0);
    // The panel then reports the stopped tool as inactive; frame picking stays on
    rerender(element({ measureActive: false, publishActive: false }));
    expect(mockFramePicking.current).toBe(true);
  });

  it("stops frame picking when publishing starts", () => {
    const { getByTestId, rerender, element } = renderOverlay({
      measureActive: false,
      publishActive: false,
    });
    fireEvent.click(getByTestId("measure-frames-button"));
    expect(mockFramePicking.current).toBe(true);
    rerender(element({ measureActive: false, publishActive: true }));
    expect(mockFramePicking.current).toBe(false);
  });
});
