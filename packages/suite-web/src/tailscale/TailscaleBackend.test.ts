// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import { TailscaleBackend } from "./TailscaleBackend";

it("reports a failing worker, but not once disposed", () => {
  const worker = {
    onerror: undefined as (() => void) | undefined | null,
    port: { postMessage: vi.fn(), close: vi.fn() },
  };
  vi.stubGlobal(
    "SharedWorker",
    vi.fn(function () {
      return worker;
    }),
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const notify = vi.fn();
  const backend = new TailscaleBackend(notify, undefined);
  worker.onerror?.();
  expect(notify).toHaveBeenCalledOnce();
  backend.dispose();
  worker.onerror?.();
  expect(notify).toHaveBeenCalledOnce();
});
