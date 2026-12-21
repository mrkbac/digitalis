// SPDX-License-Identifier: MPL-2.0

/**
 * Fails every test that calls console.error or console.warn. A test that expects the call checks
 * the mock's calls and then clears it with mockClear().
 */
export function failOnConsoleCalls(): void {
  for (const method of ["error", "warn"] as const) {
    const original = console[method];
    // Assigned rather than spied on, so tests can reach the mock as console.error / console.warn
    const mock = (console[method] = vi.fn<(...data: unknown[]) => void>());

    beforeEach(() => {
      mock.mockClear();
    });

    afterEach(() => {
      const calls = mock.mock.calls;
      if (calls.length > 0) {
        // Show the messages so they can be tracked down
        for (const call of calls) {
          original(...call);
        }
        throw new Error(
          `console.${method} was called in the test.\n\n
If this is expected, check the call values via console.${method}.mock.calls and
clear with console.${method}.mockClear()`,
        );
      }
    });
  }
}
