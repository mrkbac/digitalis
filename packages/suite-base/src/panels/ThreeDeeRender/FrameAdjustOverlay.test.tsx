/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import EventEmitter from "eventemitter3";
import * as THREE from "three";
import type { Mock } from "vitest";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { FrameAdjustOverlay } from "./FrameAdjustOverlay";
import type { Renderer } from "./Renderer";
import type { FrameAdjustment } from "./renderables/FrameAxes";
import { Transform, TransformTree } from "./transforms";
import type { FrameOffset } from "./transforms/transformOffsets";

function setup() {
  const transformTree = new TransformTree();
  transformTree.addTransform("base", "map", 0n, new Transform([1, 0, 0], [0, 0, 0, 1]));
  transformTree.addTransform("lidar", "base", 0n, new Transform([3, 4, 0], [0, 0, 0, 1]));

  const cursorOver = {
    axesOf: undefined as string | undefined,
    near: undefined as string | undefined,
  };
  const recorded: FrameAdjustment["recorded"] = { position: [3, 4, 0], rotation: [0, 0, 0, 1] };
  const frameAxes = {
    frameIdOf: vi.fn(() => cursorOver.axesOf),
    frameNear: vi.fn(() => cursorOver.near),
    adjustment: vi.fn((frameId: string): FrameAdjustment | undefined =>
      frameId === "map"
        ? undefined
        : {
            parent: "base",
            offset: { xyz: [0.5, -0.25, 0], rpy: [0, 0, 90] },
            recorded,
            result: recorded,
          },
    ),
    adjustFrame: vi.fn(),
    undoAdjustment: vi.fn(),
    isShowingOriginal: () => false,
    canUndoAdjustment: () => true,
    rotationConvention: () => "extrinsic",
  };
  const handles = { start: vi.fn(), stop: vi.fn(), setFrame: vi.fn(), setHoveredFrame: vi.fn() };
  const renderer = Object.assign(new EventEmitter(), {
    transformTree,
    config: { scene: {} },
    framePicking: false,
    ownerWindow: window,
    input: new EventEmitter(),
    gl: { domElement: document.createElement("canvas") },
    pickObject: vi.fn(async () => new THREE.Object3D()),
    setSelectedRenderable: vi.fn(),
    sceneExtensions: new Map<string, unknown>([
      ["foxglove.FrameAxes", frameAxes],
      ["foxglove.FrameHandles", handles],
    ]),
  }) as unknown as Renderer;
  const onClose = vi.fn();
  const { unmount } = render(
    <ThemeProvider isDark>
      <FrameAdjustOverlay renderer={renderer} onClose={onClose} />
    </ThemeProvider>,
  );
  const tap = async (over: Partial<typeof cursorOver>) => {
    Object.assign(cursorOver, { axesOf: undefined, near: undefined }, over);
    await act(async () => {
      renderer.input.emit("click", new THREE.Vector2(), undefined, new MouseEvent("click"));
    });
  };
  const hover = async (over: Partial<typeof cursorOver>, buttons = 0) => {
    Object.assign(cursorOver, { axesOf: undefined, near: undefined }, over);
    await act(async () => {
      const event = new MouseEvent("mousemove", { buttons });
      renderer.input.emit("mousemove", new THREE.Vector2(), undefined, event);
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
  };
  return { renderer, frameAxes, handles, onClose, tap, hover, unmount };
}

describe("FrameAdjustOverlay", () => {
  it("shows the handles and offset of a tapped frame", async () => {
    const { handles, tap } = setup();
    expect(screen.getByRole("status")).toHaveTextContent("Pick a frame's axes or label");

    await tap({ axesOf: "lidar" });
    expect(handles.setFrame).toHaveBeenLastCalledWith("lidar");
    expect(screen.getByLabelText("Frame to adjust")).toHaveValue("lidar");
    const values = screen.getAllByRole<HTMLInputElement>("spinbutton").map(({ value }) => value);
    expect(values).toEqual(["0.500", "-0.250", "0.000", "0.000", "0.000", "90.000"]);

    // Beside every axis, close to an origin
    await tap({ near: "base" });
    expect(handles.setFrame).toHaveBeenLastCalledWith("base");
    // Nothing there: keeps the frame
    await tap({});
    expect(handles.setFrame).toHaveBeenLastCalledWith("base");
  });

  it("keeps a frame picked in the list when an earlier tap finds its frame later", async () => {
    const { handles, renderer } = setup();
    let finishPick = (_object: THREE.Object3D | undefined) => {};
    vi.spyOn(renderer, "pickObject").mockReturnValueOnce(
      new Promise((resolve) => {
        finishPick = resolve;
      }),
    );
    act(() => {
      renderer.input.emit("click", new THREE.Vector2(), undefined, new MouseEvent("click"));
    });
    const input = screen.getByLabelText("Frame to adjust");
    fireEvent.change(input, { target: { value: "lidar" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(handles.setFrame).toHaveBeenLastCalledWith("lidar");

    const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as unknown as {
      frameIdOf: Mock;
    };
    frameAxes.frameIdOf.mockReturnValue("base");
    await act(async () => {
      finishPick(new THREE.Object3D());
    });
    expect(handles.setFrame).toHaveBeenLastCalledWith("lidar");
  });

  it("says why a root frame can't be moved", async () => {
    const { handles, tap } = setup();
    await tap({ axesOf: "map" });
    expect(screen.getByRole("status")).toHaveTextContent("map has no parent frame");
    expect(handles.setFrame).toHaveBeenLastCalledWith(undefined);
  });

  it("points out the frame below the cursor that a click would pick", async () => {
    const { handles, hover, renderer } = setup();
    await hover({ axesOf: "lidar" });
    expect(handles.setHoveredFrame).toHaveBeenLastCalledWith("lidar");
    // A root frame can't be moved
    await hover({ axesOf: "map" });
    expect(handles.setHoveredFrame).toHaveBeenLastCalledWith(undefined);
    await hover({ near: "base" });
    expect(handles.setHoveredFrame).toHaveBeenLastCalledWith("base");
    // Moving the camera
    await hover({ near: "base" }, 1);
    expect(handles.setHoveredFrame).toHaveBeenLastCalledWith(undefined);
    await hover({ near: "base" });
    renderer.gl.domElement.dispatchEvent(new Event("pointerleave"));
    expect(handles.setHoveredFrame).toHaveBeenLastCalledWith(undefined);
  });

  it("keeps a frame that moved away from the cursor when it was pointed out, for the click", async () => {
    const { handles, hover, renderer } = setup();
    await hover({ axesOf: "lidar" });
    // Its name is elsewhere now, so nothing is below the cursor
    await hover({});
    expect(handles.setHoveredFrame).toHaveBeenLastCalledWith("lidar");
    await act(async () => {
      renderer.input.emit("click", new THREE.Vector2(), undefined, new MouseEvent("click"));
    });
    expect(handles.setFrame).toHaveBeenLastCalledWith("lidar");

    const event = new MouseEvent("mousemove");
    await act(async () => {
      renderer.input.emit("mousemove", new THREE.Vector2(50, 0), undefined, event);
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(handles.setHoveredFrame).toHaveBeenLastCalledWith(undefined);
  });

  it("remembers where a hovered frame was found, not where the cursor went meanwhile", async () => {
    const { handles, hover, renderer, tap } = setup();
    let finishPick = () => {};
    await hover({ axesOf: "lidar" });
    // The input has one vector for all of its events
    const cursor = new THREE.Vector2();
    const move = async (x: number) => {
      cursor.x = x;
      await act(async () => {
        renderer.input.emit("mousemove", cursor, undefined, new MouseEvent("mousemove"));
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
    };
    (renderer.pickObject as Mock).mockImplementationOnce(
      async () =>
        await new Promise((resolve) => {
          finishPick = () => {
            resolve(new THREE.Object3D());
          };
        }),
    );
    await move(0);
    cursor.x = 200;
    await act(async () => {
      finishPick();
    });
    expect(handles.setHoveredFrame).toHaveBeenLastCalledWith("lidar");

    // Nothing there
    await tap({ near: undefined });
    await move(200);
    expect(handles.setHoveredFrame).toHaveBeenLastCalledWith(undefined);
  });

  it("makes a reset an undo step of its own", async () => {
    const { frameAxes, tap } = setup();
    await tap({ axesOf: "lidar" });
    fireEvent.click(screen.getByRole("button", { name: "Exact values and copy" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(frameAxes.adjustFrame).toHaveBeenLastCalledWith("lidar", undefined, { isNewStep: true });
    // And the editor leaves room to say why a frame can't be picked
    await tap({ axesOf: "map" });
    expect(screen.getByRole("status")).toHaveTextContent("map has no parent frame");
  });

  it("takes exact values, undo and Escape", async () => {
    const { frameAxes, onClose, tap } = setup();
    await tap({ axesOf: "lidar" });
    fireEvent.click(screen.getByRole("button", { name: "Undo adjustment" }));
    expect(frameAxes.undoAdjustment).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Offset x (m)"), { target: { value: "2" } });
    expect(frameAxes.adjustFrame).toHaveBeenLastCalledWith(
      "lidar",
      expect.objectContaining({ xyz: [2, -0.25, 0] }),
      { isNewStep: undefined },
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps a value when the next one is typed before a frame is drawn", async () => {
    const { frameAxes, tap } = setup();
    let offset: FrameOffset | undefined = { xyz: [0, 0, 0], rpy: [0, 0, 0] };
    frameAxes.adjustment.mockImplementation(() => ({
      parent: "base",
      offset,
      recorded: undefined,
      result: undefined,
    }));
    frameAxes.adjustFrame.mockImplementation((_frame: string, next: FrameOffset) => {
      offset = next;
    });
    await tap({ axesOf: "lidar" });
    fireEvent.change(screen.getByLabelText("Offset x (m)"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Offset y (m)"), { target: { value: "3" } });
    expect(offset.xyz).toEqual([2, 3, 0]);
  });

  it("copies nothing while there is no transform at the current time", async () => {
    const { frameAxes, tap } = setup();
    frameAxes.adjustment.mockReturnValue({
      parent: "base",
      offset: { xyz: [0.5, 0, 0], rpy: [0, 0, 0] },
      recorded: undefined,
      result: undefined,
    });
    await tap({ axesOf: "lidar" });
    fireEvent.click(screen.getByRole("button", { name: "Exact values and copy" }));
    expect(screen.getByRole("button", { name: "Copy as…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reset" })).toBeEnabled();
  });

  it("gives clicks back when it closes", () => {
    const { renderer, handles, unmount } = setup();
    expect(renderer.framePicking).toBe(true);
    unmount();
    expect(renderer.framePicking).toBe(false);
    expect(handles.stop).toHaveBeenCalled();
  });
});
