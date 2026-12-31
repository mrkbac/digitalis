/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, render } from "@testing-library/react";

import Slider from "./Slider";

// The slider spans x 0..1000.
function setup() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 1000, 20),
  );
  const onChange = vi.fn();
  const onHoverOut = vi.fn();
  const { container } = render(<Slider fraction={0} onChange={onChange} onHoverOut={onHoverOut} />);
  const slider = container.firstElementChild!;
  return { slider, onChange, onHoverOut };
}

// jsdom has no PointerEvent: a MouseEvent with a pointerId stands in for one.
function pointer(
  target: EventTarget,
  type: string,
  init: { pointerId?: number; pointerType?: string; clientX?: number },
): void {
  act(() => {
    target.dispatchEvent(
      Object.assign(new MouseEvent(type, { bubbles: true, clientX: init.clientX ?? 0 }), {
        pointerId: init.pointerId ?? 1,
        pointerType: init.pointerType ?? "mouse",
      }),
    );
  });
}

function windowPointer(
  type: string,
  init: { pointerId?: number; pointerType?: string; clientX?: number },
): void {
  pointer(window, type, init);
}

describe("Slider", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("seeks while dragging and stops on pointerup", () => {
    const { slider, onChange } = setup();
    pointer(slider, "pointerdown", { pointerId: 1, clientX: 100 });
    expect(onChange).toHaveBeenLastCalledWith(0.1);
    windowPointer("pointermove", { clientX: 500 });
    expect(onChange).toHaveBeenLastCalledWith(0.5);
    windowPointer("pointerup", {});
    onChange.mockClear();
    pointer(slider, "pointermove", { pointerId: 1, clientX: 700 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(["pointercancel", "lostpointercapture"])("ends the drag on %s", (type) => {
    const { slider, onChange } = setup();
    pointer(slider, "pointerdown", { pointerId: 3, clientX: 100 });
    windowPointer(type, { pointerId: 3 });
    onChange.mockClear();
    // Hovering afterwards no longer seeks
    pointer(slider, "pointermove", { pointerId: 1, clientX: 700 });
    windowPointer("pointermove", { pointerId: 3, clientX: 800 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("ends the drag when the window loses focus", () => {
    const { slider, onChange } = setup();
    pointer(slider, "pointerdown", { pointerId: 1, clientX: 100 });
    act(() => {
      window.dispatchEvent(new FocusEvent("blur"));
    });
    onChange.mockClear();
    pointer(slider, "pointermove", { pointerId: 1, clientX: 700 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("ignores another finger", () => {
    const { slider, onChange } = setup();
    pointer(slider, "pointerdown", { pointerId: 2, clientX: 100 });
    windowPointer("pointerup", { pointerId: 5 });
    windowPointer("pointermove", { pointerId: 5, clientX: 900 });
    expect(onChange).toHaveBeenLastCalledWith(0.1);
    windowPointer("pointermove", { pointerId: 2, clientX: 300 });
    expect(onChange).toHaveBeenLastCalledWith(0.3);
  });

  it("keeps the drag when a second finger touches the slider", () => {
    const { slider, onChange } = setup();
    pointer(slider, "pointerdown", { pointerId: 1, clientX: 100 });
    onChange.mockClear();
    pointer(slider, "pointerdown", { pointerId: 2, clientX: 900 });
    windowPointer("pointermove", { pointerId: 2, clientX: 800 });
    expect(onChange).not.toHaveBeenCalled();
    windowPointer("pointermove", { pointerId: 1, clientX: 300 });
    expect(onChange).toHaveBeenLastCalledWith(0.3);
  });

  it.each(["pointerup", "pointercancel"])("ends a finger's hover on %s", (type) => {
    const { slider, onHoverOut } = setup();
    // The mouse events after an earlier tap have no mouseleave
    act(() => {
      slider.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    pointer(slider, "pointerover", { pointerType: "touch" });
    pointer(slider, "pointerdown", { pointerType: "touch", clientX: 100 });
    windowPointer("pointermove", { pointerType: "touch", clientX: 500 });
    expect(onHoverOut).not.toHaveBeenCalled();
    windowPointer(type, { pointerType: "touch" });
    expect(onHoverOut).toHaveBeenCalled();
  });

  it("keeps hovering when the mouse button is released over the slider", () => {
    const { slider, onHoverOut } = setup();
    pointer(slider, "pointerover", {});
    pointer(slider, "pointerdown", { clientX: 100 });
    windowPointer("pointerup", {});
    expect(onHoverOut).not.toHaveBeenCalled();
    pointer(slider, "pointerout", {});
    expect(onHoverOut).toHaveBeenCalledOnce();
  });

  it("stops hovering when the mouse button is released outside of the slider", () => {
    const { slider, onHoverOut } = setup();
    pointer(slider, "pointerover", {});
    pointer(slider, "pointerdown", { clientX: 100 });
    pointer(slider, "pointerout", {});
    expect(onHoverOut).not.toHaveBeenCalled();
    windowPointer("pointerup", {});
    expect(onHoverOut).toHaveBeenCalledOnce();
  });
});
