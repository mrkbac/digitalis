/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { NumberInput } from "./NumberInput";

beforeAll(() => {
  // jsdom has no pointer capture
  HTMLElement.prototype.setPointerCapture = () => {};
  HTMLElement.prototype.releasePointerCapture = () => {};
  HTMLElement.prototype.hasPointerCapture = () => true;
});

/** jsdom's PointerEvent drops pointerId, pointerType and clientX: set them on a plain event */
function pointer(type: string, init: { x: number; pointerType?: string; pointerId?: number }) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.x });
  Object.assign(event, {
    pointerId: init.pointerId ?? 1,
    pointerType: init.pointerType ?? "touch",
  });
  return event;
}

function renderInput(value = 10) {
  const onChange = vi.fn();
  render(<NumberInput value={value} onChange={onChange} inputAriaLabel="Size" />);
  return { input: screen.getByRole("spinbutton", { name: "Size" }), onChange };
}

describe("NumberInput scrub", () => {
  it("scrubs with a touch drag, which has no movementX", () => {
    const { input, onChange } = renderInput();
    fireEvent(input, pointer("pointerdown", { x: 100 }));
    fireEvent(input, pointer("pointermove", { x: 110 })); // past the dead zone: starts the scrub
    fireEvent(input, pointer("pointermove", { x: 130 }));
    fireEvent(input, pointer("pointermove", { x: 150 }));
    fireEvent(input, pointer("pointerup", { x: 150 }));
    expect(onChange).toHaveBeenCalled();
    const values = onChange.mock.calls.map(([value]) => value as number);
    expect(values.at(-1)).toBeGreaterThan(10);
    // Increasing all the way, no jumps back
    expect(values).toEqual([...values].sort((a, b) => a - b));
  });

  it("leaves the value alone for a tap that wobbles a few pixels", () => {
    const { input, onChange } = renderInput();
    fireEvent(input, pointer("pointerdown", { x: 100 }));
    fireEvent(input, pointer("pointermove", { x: 104 }));
    fireEvent(input, pointer("pointerup", { x: 104 }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("stops when the browser cancels the pointer (it took the gesture)", () => {
    const { input, onChange } = renderInput();
    fireEvent(input, pointer("pointerdown", { x: 100 }));
    fireEvent(input, pointer("pointercancel", { x: 100 }));
    fireEvent(input, pointer("pointermove", { x: 200 }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("scrubs down when dragged left with a mouse", () => {
    const { input, onChange } = renderInput();
    fireEvent(input, pointer("pointerdown", { x: 100, pointerType: "mouse" }));
    fireEvent(input, pointer("pointermove", { x: 95, pointerType: "mouse" }));
    fireEvent(input, pointer("pointermove", { x: 80, pointerType: "mouse" }));
    expect(onChange.mock.calls.at(-1)?.[0]).toBeLessThan(10);
  });
});

describe("NumberInput steady", () => {
  function Steady({ onChange }: { onChange: (value: number | undefined) => void }) {
    const [value, setValue] = useState<number | undefined>(0.5);
    return (
      <NumberInput
        isSteady
        precision={3}
        value={value}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
        inputAriaLabel="Size"
      />
    );
  }

  it("keeps what is typed until the field is left, and then shows all decimals", () => {
    const onChange = vi.fn();
    render(<Steady onChange={onChange} />);
    const input = screen.getByRole<HTMLInputElement>("spinbutton", { name: "Size" });
    expect(input.value).toBe("0.500");

    // The browser gives an empty text for a lone minus: the value stays, and so does the minus
    fireEvent.change(input, { target: { value: "" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "-1.20" } });
    expect(input.value).toBe("-1.20");
    expect(onChange).toHaveBeenLastCalledWith(-1.2);
    fireEvent.blur(input);
    expect(input.value).toBe("-1.200");
  });
});

describe("NumberInput with a scrub of its own", () => {
  it("lands on round numbers when dragged and keeps what is typed", () => {
    const onChange = vi.fn();
    render(
      <NumberInput
        value={40_000}
        scrub={{ step: 1000, precision: -2 }}
        precision={0}
        onChange={onChange}
        inputAriaLabel="Size"
      />,
    );
    const input = screen.getByRole("spinbutton", { name: "Size" });
    fireEvent(input, pointer("pointerdown", { x: 100, pointerType: "mouse" }));
    fireEvent(input, pointer("pointermove", { x: 105, pointerType: "mouse" }));
    // 0.1 * 7^1.5 steps
    fireEvent(input, pointer("pointermove", { x: 112, pointerType: "mouse" }));
    expect(onChange).toHaveBeenLastCalledWith(41_900);

    fireEvent.change(input, { target: { value: "12.345" } });
    expect(onChange).toHaveBeenLastCalledWith(12.345);
  });
});
