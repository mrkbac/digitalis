// SPDX-License-Identifier: MPL-2.0

import { sharedWorkerBaseApi } from "./sharedWorkerBaseApi";

type Scope = {
  onerror?: (event: { error: unknown }) => void;
  onunhandledrejection?: (event: { reason: unknown }) => void;
};
const scope = global as unknown as Scope;

function stubSharedWorker(): void {
  vi.stubGlobal("self", global);
  vi.stubGlobal("SharedWorkerGlobalScope", { [Symbol.hasInstance]: () => true });
}

describe("sharedWorkerBaseApi", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    scope.onerror = undefined;
    scope.onunhandledrejection = undefined;
  });

  it("throws outside a SharedWorker", () => {
    expect(() => sharedWorkerBaseApi()).toThrow("Not in a SharedWorker.");
  });

  it("queues errors until a handler registers, then passes them on directly", () => {
    stubSharedWorker();
    const api = sharedWorkerBaseApi();

    scope.onerror?.({ error: new Error("first") });
    scope.onunhandledrejection?.({ reason: new Error("second") });
    scope.onunhandledrejection?.({ reason: "third" });

    const handler = vi.fn();
    api.onError(handler);
    expect(handler.mock.calls).toEqual([["Error: first"], ["second"], ["third"]]);

    scope.onerror?.({ error: "fourth" });
    expect(handler).toHaveBeenLastCalledWith("fourth");

    const later = vi.fn();
    api.onError(later);
    expect(later).not.toHaveBeenCalled();
  });

  it("closes the worker from the inside", () => {
    stubSharedWorker();
    const close = vi.fn();
    vi.stubGlobal("close", close);

    sharedWorkerBaseApi().close();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
