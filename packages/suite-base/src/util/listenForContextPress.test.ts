/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { listenForContextPress } from "./listenForContextPress";

// jsdom has no PointerEvent; a MouseEvent with pointer fields reaches the same listeners.
class FakePointerEvent extends MouseEvent {
  public pointerId: number;
  public pointerType: string;
  public isPrimary: boolean;
  public constructor(type: string, init: PointerEventInit) {
    super(type, { cancelable: true, ...init });
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? "touch";
    this.isPrimary = init.isPrimary ?? this.pointerId === 1;
  }
}

function pointer(target: Element, type: string, init: PointerEventInit = {}): Event {
  const event = new FakePointerEvent(type, { bubbles: true, ...init });
  target.dispatchEvent(event);
  return event;
}

const FRAME_MS = 16;

function setup(inner = document.createElement("canvas")) {
  const panel = document.createElement("div");
  panel.append(inner);
  document.body.append(panel);
  const onPress = vi.fn(() => true);
  const remove = listenForContextPress(panel, onPress);
  return { inner, onPress, remove };
}

describe("listenForContextPress", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("PointerEvent", FakePointerEvent);
    // jsdom has no layout, so the target of the event counts
    document.elementFromPoint = () => null;
  });
  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reports a still finger after half a second, although the canvas cancels its touches", () => {
    const { inner, onPress } = setup();
    pointer(inner, "pointerdown", { clientX: 30, clientY: 40 });
    pointer(inner, "pointermove", { clientX: 34, clientY: 43 });
    vi.advanceTimersByTime(499);
    expect(onPress).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1 + FRAME_MS);
    expect(onPress).toHaveBeenCalledExactlyOnceWith({ clientX: 30, clientY: 40, target: inner });
  });

  it.each<[string, (target: Element) => void]>([
    ["the finger moves", (target) => pointer(target, "pointermove", { clientX: 11 })],
    ["a second finger lands", (target) => pointer(target, "pointerdown", { pointerId: 2 })],
    ["the finger lifts", (target) => pointer(target, "pointerup")],
    ["the browser scrolls", (target) => pointer(target, "pointercancel")],
  ])("reports nothing when %s first", (_name, act) => {
    const { inner, onPress } = setup();
    pointer(inner, "pointerdown");
    vi.advanceTimersByTime(300);
    act(inner);
    vi.advanceTimersByTime(1000);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("reports nothing when a busy page delivers the finger's move after the half second", () => {
    const { inner, onPress } = setup();
    pointer(inner, "pointerdown");
    vi.advanceTimersByTime(500);
    pointer(inner, "pointermove", { clientX: 30 });
    vi.advanceTimersByTime(1000);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("does not take a quick tap for a long press when a busy page delivers its end late", () => {
    const { inner, onPress } = setup();
    let blockedMs = 0;
    const now = performance.now.bind(performance);
    vi.spyOn(performance, "now").mockImplementation(() => now() + blockedMs);

    // The timer runs before the queued release does
    pointer(inner, "pointerdown");
    blockedMs = 600;
    vi.advanceTimersByTime(500 + FRAME_MS);
    pointer(inner, "pointerup");
    vi.advanceTimersByTime(1000);
    expect(onPress).not.toHaveBeenCalled();

    // A finger that is still down gets its menu a moment later
    pointer(inner, "pointerdown");
    blockedMs = 1200;
    vi.advanceTimersByTime(500 + 100 + 2 * FRAME_MS);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("ends the panel's own gesture, so releasing neither pans nor clicks", () => {
    // Given a panel that follows the finger
    const { inner } = setup();
    const seen: string[] = [];
    for (const type of ["pointermove", "pointerup", "pointercancel", "click"]) {
      inner.addEventListener(type, () => seen.push(type));
    }

    // When a long press opens the menu and the finger then drifts and lifts
    pointer(inner, "pointerdown");
    vi.advanceTimersByTime(500 + FRAME_MS);
    pointer(inner, "pointermove", { clientX: 50 });
    pointer(inner, "pointerup", { clientX: 50 });
    inner.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    // Then the panel only sees its gesture canceled
    expect(seen).toEqual(["pointercancel"]);

    // And the next tap reaches it again
    pointer(inner, "pointerdown");
    pointer(inner, "pointerup");
    inner.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(seen).toEqual(["pointercancel", "pointerup", "click"]);
  });

  it("leaves the gesture alone when no menu opened", () => {
    const { inner, onPress } = setup();
    onPress.mockReturnValue(false);
    const onUp = vi.fn();
    inner.addEventListener("pointerup", onUp);
    pointer(inner, "pointerdown");
    vi.advanceTimersByTime(500 + FRAME_MS);
    pointer(inner, "pointerup");
    expect(onUp).toHaveBeenCalledTimes(1);
  });

  it("reports one press when the browser reports the long press as well", () => {
    // Before the timer
    const { inner, onPress } = setup();
    pointer(inner, "pointerdown");
    pointer(inner, "contextmenu");
    vi.advanceTimersByTime(500 + FRAME_MS);
    expect(onPress).toHaveBeenCalledTimes(1);
    pointer(inner, "pointerup");

    // After the timer
    pointer(inner, "pointerdown");
    vi.advanceTimersByTime(500 + FRAME_MS);
    expect(pointer(inner, "contextmenu").defaultPrevented).toBe(true);
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it("allows a right-click to jitter but not to drag", () => {
    const { inner, onPress } = setup();
    const mouse = (type: string, clientX: number) =>
      inner.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 2, clientX }));
    mouse("mousedown", 0);
    mouse("mousemove", 2);
    mouse("mouseup", 2);
    expect(onPress).toHaveBeenCalledTimes(1);
    mouse("mousedown", 0);
    mouse("mousemove", 8);
    mouse("mouseup", 8);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("leaves text fields to the browser and buttons to their own long press", () => {
    const input = setup(document.createElement("input") as unknown as HTMLCanvasElement);
    pointer(input.inner, "pointerdown");
    vi.advanceTimersByTime(500 + FRAME_MS);
    expect(pointer(input.inner, "contextmenu").defaultPrevented).toBe(false);
    expect(input.onPress).not.toHaveBeenCalled();

    const button = setup(document.createElement("button") as unknown as HTMLCanvasElement);
    pointer(button.inner, "pointerdown");
    vi.advanceTimersByTime(500 + FRAME_MS);
    expect(button.onPress).not.toHaveBeenCalled();

    button.inner.dataset.contextPress = "";
    pointer(button.inner, "pointerdown");
    vi.advanceTimersByTime(500 + FRAME_MS);
    expect(button.onPress).toHaveBeenCalledTimes(1);
  });

  it("reports what is under the finger when the browser sends the touch to a button nearby", () => {
    const name = document.createElement("span");
    const button = document.createElement("button");
    const row = document.createElement("div");
    row.append(name, button);
    const { onPress } = setup(row as unknown as HTMLCanvasElement);
    document.elementFromPoint = () => name;
    const onCancel = vi.fn();
    button.addEventListener("pointercancel", onCancel);

    pointer(button, "pointerdown", { clientX: 5, clientY: 6 });
    vi.advanceTimersByTime(500 + FRAME_MS);
    expect(onPress).toHaveBeenCalledExactlyOnceWith({ clientX: 5, clientY: 6, target: name });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("stops listening once removed, also in the middle of a press", () => {
    const { inner, onPress, remove } = setup();
    pointer(inner, "pointerdown");
    remove();
    vi.advanceTimersByTime(500 + FRAME_MS);
    pointer(inner, "contextmenu");
    expect(onPress).not.toHaveBeenCalled();
  });
});
