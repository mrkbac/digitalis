/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import type { Map as MapLibreMap } from "maplibre-gl";

import { FollowCamera, type FollowTarget } from "./FollowCamera";
import { FOLLOW_MOVE_EVENT } from "./config";

vi.mock("maplibre-gl", () => ({
  LngLat: class {
    public constructor(
      public lng: number,
      public lat: number,
    ) {}
  },
}));

type Adjust = (camera: { center: { lng: number; lat: number } }) => object;

const ROBOT: FollowTarget = { center: [10, 50] };

function setup(target: FollowTarget = ROBOT) {
  const listeners = new Map<string, (event: object) => void>();
  const element = document.createElement("div");
  let adjust: Adjust | undefined;
  let center = { lng: 0, lat: 0 };
  const emit = (type: string, event: object = {}) => listeners.get(type)?.(event);
  const move = (to: FollowTarget, data: object) => {
    center = { lng: to.center[0], lat: to.center[1] };
    emit("movestart", data);
    emit("moveend", data);
  };
  const map = {
    on: (type: string, listener: (event: object) => void) => listeners.set(type, listener),
    off: (type: string) => listeners.delete(type),
    setTransformCameraUpdate: (value: Adjust) => {
      adjust = value;
    },
    getCanvasContainer: () => element,
    getCenter: () => center,
    getBearing: () => 0,
    getPitch: () => 0,
    getBounds: () => ({ contains: () => true }),
    stop: vi.fn(),
    jumpTo: vi.fn(move),
    easeTo: vi.fn(),
  };
  const listener = { onPause: vi.fn(), onResume: vi.fn() };
  const camera = new FollowCamera(map as unknown as MapLibreMap, listener);
  camera.setTarget(target, { isSmooth: false });
  map.jumpTo.mockClear();
  /** What the map shows when a gesture moves the center to `lng`, `lat` */
  const propose = (lng: number, lat: number) => adjust!({ center: { lng, lat } });
  return { camera, map, listener, emit, propose, element };
}

const finger = (x: number, y: number) => ({ clientX: x, clientY: y });
const touches = (...points: object[]) => ({ originalEvent: { touches: points } });

describe("FollowCamera", () => {
  it("leaves the map alone after a pan until resumed", () => {
    const { camera, map, listener, emit, propose } = setup();
    const mouse = { originalEvent: {} };
    emit("movestart", mouse);
    emit("drag", mouse);
    emit("moveend", mouse);
    camera.setTarget({ center: [11, 50] }, { isSmooth: false });

    expect(listener.onPause).toHaveBeenCalledOnce();
    expect(map.jumpTo).not.toHaveBeenCalled();
    expect(propose(3, 4)).toEqual({});

    camera.resume();
    expect(listener.onResume).toHaveBeenCalledOnce();
    expect(map.easeTo.mock.lastCall?.[0]).toMatchObject({ center: [11, 50] });
  });

  it("zooms around the latest position and doesn't interrupt the zoom", () => {
    const { camera, map, listener, emit, propose } = setup();
    emit("movestart", { originalEvent: {} });
    camera.setTarget({ center: [11, 50] }, { isSmooth: false });

    expect(propose(3, 4)).toEqual({ center: { lng: 11, lat: 50 } });
    expect(map.jumpTo).not.toHaveBeenCalled();
    emit("moveend", { originalEvent: {} });
    expect(map.jumpTo).toHaveBeenCalledOnce();
    expect(listener.onPause).not.toHaveBeenCalled();
  });

  it("holds the map while a finger or button is down", () => {
    const { camera, map, element } = setup();
    document.body.append(element);
    element.dispatchEvent(new Event("pointerdown"));
    camera.setTarget({ center: [11, 50] }, { isSmooth: false });
    expect(map.jumpTo).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("pointerup"));
    expect(map.jumpTo).toHaveBeenCalledWith({ center: [11, 50] }, FOLLOW_MOVE_EVENT);
  });

  it("lets the finger left from a pinch pan, without a jump, but not by lifting it", () => {
    const { listener, emit, propose } = setup();
    emit("touchstart", touches(finger(0, 0), finger(50, 0)));
    emit("movestart", touches(finger(0, 0), finger(50, 0)));
    emit("drag", touches(finger(5, 0), finger(90, 0)));
    emit("drag", touches(finger(5, 0)));
    emit("drag", touches(finger(9, 4)));
    expect(listener.onPause).not.toHaveBeenCalled();

    // The pinch alone would have moved the center by 1° east
    propose(11, 50);
    emit("drag", touches(finger(20, 0)));
    expect(listener.onPause).toHaveBeenCalledOnce();
    expect(propose(11, 50)).toEqual({ center: { lng: 10, lat: 50 } });
    expect(propose(12, 51)).toEqual({ center: { lng: 11, lat: 51 } });
  });

  it("pauses when rotated by hand only while the target sets the bearing", () => {
    const north = setup();
    north.emit("rotatestart", { originalEvent: {} });
    expect(north.listener.onPause).not.toHaveBeenCalled();

    const headingUp = setup({ ...ROBOT, bearing: 90 });
    headingUp.emit("rotatestart", FOLLOW_MOVE_EVENT);
    expect(headingUp.listener.onPause).not.toHaveBeenCalled();
    headingUp.emit("rotatestart", { originalEvent: {} });
    expect(headingUp.listener.onPause).toHaveBeenCalledOnce();
  });

  it("pauses for arrow keys, but not for zoom keys or with Shift", () => {
    const { listener, emit } = setup();
    emit("move", { originalEvent: { key: "+" } });
    emit("move", { originalEvent: { key: "ArrowUp", shiftKey: true } });
    expect(listener.onPause).not.toHaveBeenCalled();
    emit("move", { originalEvent: { key: "ArrowUp", shiftKey: false } });
    expect(listener.onPause).toHaveBeenCalledOnce();
  });

  it("leaves moves by hand alone without a target", () => {
    const { camera, listener, emit, propose } = setup();
    camera.setTarget(undefined, { isSmooth: false });
    emit("drag", { originalEvent: {} });
    emit("boxzoomend");
    expect(listener.onPause).not.toHaveBeenCalled();
    expect(propose(3, 4)).toEqual({});
  });

  it("stays paused when the first target comes after the move to another place", () => {
    const { camera, map, listener } = setup();
    camera.setTarget(undefined, { isSmooth: false });
    camera.pause();
    expect(listener.onPause).toHaveBeenCalledOnce();
    camera.setTarget({ center: [11, 51] }, { isSmooth: false });
    expect(map.jumpTo).not.toHaveBeenCalled();
    camera.resume();
    expect(map.easeTo).toHaveBeenCalledOnce();
  });
});
