/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import type { Renderer } from "../Renderer";
import { Transform, TransformTree } from "../transforms";
import { MeasurementTool } from "./MeasurementTool";

/** Picks resolve asynchronously; a macrotask runs after every pending pick has */
async function flushPicks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function createTool() {
  const transformTree = new TransformTree();
  const addBase = () => transformTree.addTransform("base", "map", 0n, Transform.Identity());
  addBase();

  const listeners = new Map<string, (cursor: THREE.Vector2) => void>();
  const canvas = document.createElement("canvas");
  document.createElement("div").appendChild(canvas);
  const picks: THREE.Vector3[] = [];
  const renderer = {
    transformTree,
    on: vi.fn(),
    off: vi.fn(),
    settings: { setNodesForKey: vi.fn() },
    queueAnimationFrame: vi.fn(),
    setSelectedRenderable: vi.fn(),
    currentTime: 0n,
    gl: { domElement: canvas },
    ownerWindow: window,
    cameraHandler: { getActiveCamera: () => new THREE.PerspectiveCamera() },
    input: {
      canvasSize: new THREE.Vector2(100, 100),
      addListener: (event: string, fn: (cursor: THREE.Vector2) => void) => listeners.set(event, fn),
      removeListener: vi.fn(),
    },
    pickPoint: async (_cursor: THREE.Vector2, out: THREE.Vector3, camera?: THREE.Camera) => {
      if (camera) {
        // Profile samples look straight down onto a surface at z = 2
        return out.set(camera.position.x, camera.position.y, 2);
      }
      const pick = picks.shift();
      return pick ? out.copy(pick) : undefined;
    },
  } as unknown as Renderer;

  const tool = new MeasurementTool(renderer);
  const frame = () => {
    tool.startFrame(0n, "base", "map");
  };
  frame();
  return { tool, transformTree, addBase, frame, listeners, picks, canvas };
}

async function setup(kind: "distance" | "profile" = "distance") {
  const { tool, transformTree, addBase, frame, listeners, picks, canvas } = createTool();
  tool.startMeasuring(kind);
  picks.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(3, 4, 0));
  listeners.get("click")!(new THREE.Vector2(10, 10));
  await flushPicks();
  listeners.get("click")!(new THREE.Vector2(20, 20));
  await flushPicks();
  if (kind === "profile") {
    picks.push(new THREE.Vector3(3, 4, 0)); // the cursor point, dropped when finishing
    frame();
    await flushPicks();
  }
  tool.stopMeasuring();
  await flushPicks();
  frame();
  return { tool, transformTree, addBase, frame, listeners, picks, canvas };
}

describe("MeasurementTool", () => {
  it("places a clicked point even when a cursor preview starts while its pick is pending", async () => {
    const { tool, frame, listeners, picks } = createTool();
    tool.startMeasuring("distance");
    const cursor = new THREE.Vector2(10, 10);
    picks.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(9, 9, 9));
    listeners.get("mousemove")!(cursor);
    listeners.get("click")!(cursor);
    frame(); // the preview for the moved cursor picks (9, 9, 9) after the click's pick
    await flushPicks();
    picks.push(new THREE.Vector3(3, 4, 0));
    listeners.get("click")!(new THREE.Vector2(20, 20));
    await flushPicks();
    frame();
    expect(tool.measurements).toHaveLength(1);
    expect(tool.measurements[0]!.summary.details[0]).toBe("P1: 0.000, 0.000, 0.000");
    expect(tool.measurements[0]!.summary.label).toBe("5.00 m");
  });

  it("finishes with a point whose pick is still pending", async () => {
    const { tool, frame, listeners, picks } = createTool();
    tool.startMeasuring("distance");
    picks.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(3, 4, 0));
    listeners.get("click")!(new THREE.Vector2(10, 10));
    await flushPicks();
    listeners.get("click")!(new THREE.Vector2(20, 20));
    tool.finishMeasurement();
    await flushPicks();
    frame();
    expect(tool.measurements).toHaveLength(1);
    expect(tool.measurements[0]!.summary.label).toBe("5.00 m");
  });

  it("deletes a point whose pick is still pending instead of the selected measurement", async () => {
    const { tool, listeners, picks, canvas } = await setup();
    tool.selectedId = tool.measurements[0]!.id;
    tool.startMeasuring("distance");
    picks.push(new THREE.Vector3(1, 1, 0));
    listeners.get("click")!(new THREE.Vector2(10, 10));
    // Delete from inside the panel while that click's pick is pending
    document.body.appendChild(canvas.parentElement!);
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    await flushPicks();
    canvas.parentElement!.remove();
    expect(tool.measurements).toHaveLength(1);
  });

  it("deletes a measurement whose completing click is still pending", async () => {
    const { tool, listeners, picks, canvas } = await setup();
    tool.startMeasuring("distance");
    picks.push(new THREE.Vector3(1, 1, 0));
    listeners.get("click")!(new THREE.Vector2(10, 10));
    await flushPicks();
    picks.push(new THREE.Vector3(2, 1, 0));
    listeners.get("click")!(new THREE.Vector2(20, 10));
    // Delete while the second click, which completes the distance, is still being picked
    document.body.appendChild(canvas.parentElement!);
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    await flushPicks();
    canvas.parentElement!.remove();
    expect(tool.measurements).toHaveLength(1);
  });

  it("drops a pending Delete once measuring stops", async () => {
    const { tool, listeners, picks, canvas } = await setup();
    tool.startMeasuring("polyline");
    picks.push(new THREE.Vector3(1, 1, 0), new THREE.Vector3(2, 1, 0));
    listeners.get("click")!(new THREE.Vector2(10, 10));
    await flushPicks();
    listeners.get("click")!(new THREE.Vector2(20, 10));
    await flushPicks();
    picks.push(new THREE.Vector3(3, 1, 0));
    listeners.get("click")!(new THREE.Vector2(30, 10));
    // Delete while that click is pending, then stop (saving the polyline) and start a new draft
    document.body.appendChild(canvas.parentElement!);
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    canvas.parentElement!.remove();
    tool.stopMeasuring();
    tool.startMeasuring("distance");
    await flushPicks();
    expect(tool.measurements).toHaveLength(2);
  });

  it("marks a measurement unavailable while its transform is missing and recovers", async () => {
    const { tool, transformTree, addBase, frame } = await setup();
    expect(tool.measurements).toHaveLength(1);
    expect(tool.measurements[0]!.unavailable).toBe(false);
    expect(tool.measurements[0]!.summary.label).toContain("5");
    const copied = tool.copyText();
    expect(copied).toContain("5");

    // Seek back to before the transform was published
    transformTree.clear();
    frame();
    const info = tool.measurements[0]!;
    expect(info.unavailable).toBe(true);
    expect(info.summary.label).toBe("— (missing transform map)");
    expect(info.summary.details).toEqual([]);
    expect(tool.copyText()).toBe("");
    expect(tool.copyText(info.id)).toBe("");

    // The transform returns
    addBase();
    frame();
    expect(tool.measurements[0]!.unavailable).toBe(false);
    expect(tool.copyText()).toBe(copied);
  });

  it("does not name a present frame when only the path between frames is missing", async () => {
    const { tool, transformTree, frame } = await setup();
    // Every frame exists, but the result frame isn't connected to the measurement's frame
    transformTree.addTransform("other", "elsewhere", 0n, Transform.Identity());
    tool.setResultFrame("other");
    frame();
    expect(tool.measurements[0]!.unavailable).toBe(true);
    expect(tool.measurements[0]!.summary.label).toBe("— (transform unavailable)");
    expect(tool.copyText()).toBe("");
  });

  it("stays fixed in the world when the display frame moves", async () => {
    const { tool, transformTree, frame } = await setup();
    expect(tool.measurements[0]!.summary.details[0]).toBe("P1: 0.000, 0.000, 0.000");
    // The robot drives 1 m forward: the world point is now 1 m behind it
    transformTree.clear();
    transformTree.addTransform("base", "map", 0n, new Transform([1, 0, 0], [0, 0, 0, 1]));
    frame();
    expect(tool.measurements[0]!.summary.details[0]).toBe("P1: -1.000, 0.000, 0.000");
    expect(tool.measurements[0]!.summary.label).toContain("5");
  });

  it("samples the profile straight below the line", async () => {
    const { tool } = await setup("profile");
    const profile = tool.measurements[0]!.summary.profile!;
    expect(profile.z.length).toBeGreaterThan(10);
    expect(profile.z[0]).toBe(0);
    expect(profile.z.at(-1)).toBe(0);
    expect(profile.z.slice(1, -1).every((z) => z === 2)).toBe(true);
    expect(profile.x.at(-1)).toBeCloseTo(5);
  });

  it("picks a position in the fixed and the display frame", async () => {
    // Given a display frame 10 m along x of the fixed frame
    const { tool, transformTree, picks } = createTool();
    transformTree.addTransform("base", "map", 0n, new Transform([10, 0, 0], [0, 0, 0, 1]));

    // When a surface is under the cursor
    picks.push(new THREE.Vector3(1, 2, 3));
    const position = await tool.pickPosition(new THREE.Vector2(10, 10));

    // Then the point drawn at 1, 2, 3 is given in both frames
    expect(tool.positionFrames()).toEqual({ fixed: "map", display: "base" });
    expect(position?.display.toArray()).toEqual([1, 2, 3]);
    expect(position?.fixed.toArray()).toEqual([11, 2, 3]);
  });

  it("says whether the measurement being placed can be finished", async () => {
    const { tool, frame, listeners, picks } = createTool();
    tool.startMeasuring("polyline");
    // The point under the cursor isn't placed yet
    picks.push(new THREE.Vector3(0, 0, 0));
    listeners.get("mousemove")!(new THREE.Vector2(10, 10));
    frame();
    await flushPicks();
    expect(tool.getDraftState()).toBeUndefined();

    for (const expected of ["incomplete", "finishable"]) {
      picks.push(new THREE.Vector3(3, 4, 0));
      listeners.get("click")!(new THREE.Vector2(20, 20));
      await flushPicks();
      expect(tool.getDraftState()).toBe(expected);
    }
    tool.finishMeasurement();
    await flushPicks();
    expect(tool.getDraftState()).toBeUndefined();
    expect(tool.measurements).toHaveLength(1);
  });

  it("measures from a picked position to the next click", async () => {
    const { tool, frame, listeners, picks } = createTool();
    picks.push(new THREE.Vector3(0, 0, 0));
    const position = await tool.pickPosition(new THREE.Vector2(10, 10));
    tool.measureFrom(position!);
    picks.push(new THREE.Vector3(3, 4, 0));
    listeners.get("click")!(new THREE.Vector2(20, 20));
    await flushPicks();
    frame();
    expect(tool.measurements).toHaveLength(1);
    expect(tool.measurements[0]!.summary.label).toBe("5.00 m");
  });
});
