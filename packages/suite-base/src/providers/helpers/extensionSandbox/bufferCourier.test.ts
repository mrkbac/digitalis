// SPDX-License-Identifier: MPL-2.0

import { BufferCourier, CourierRequest } from "./bufferCourier";

function setup() {
  const requests: CourierRequest[] = [];
  const courier = new BufferCourier(() => ({
    postMessage: (request: CourierRequest) => {
      requests.push(request);
    },
  }));
  const ofType = (type: CourierRequest["type"]) => requests.filter((req) => req.type === type);
  return { courier, ofType };
}

describe("BufferCourier", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("copies a view once for all frames that show it", () => {
    const { courier, ofType } = setup();
    const view = new Uint8Array([1, 2, 3, 4]).subarray(1, 3);

    const first = courier.send(view, 10);
    const second = courier.send(view, 11);

    expect(second).toBe(first);
    expect(ofType("hold")).toEqual([
      { type: "hold", id: first, buffer: new Uint8Array([2, 3]).buffer },
    ]);
    expect(ofType("send")).toEqual([
      { type: "send", id: first, frame: 10 },
      { type: "send", id: first, frame: 11 },
    ]);
  });

  it("drops a buffer that nothing asks for any more and copies it again when needed", () => {
    const { courier, ofType } = setup();
    const view = new Uint8Array([1]);
    const id = courier.send(view, 10);

    vi.advanceTimersByTime(3000);

    expect(ofType("drop")).toEqual([{ type: "drop", id }]);
    expect(courier.send(view, 10)).not.toBe(id);
    expect(ofType("hold")).toHaveLength(2);
  });
});
