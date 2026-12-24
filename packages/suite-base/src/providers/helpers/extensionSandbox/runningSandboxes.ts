// SPDX-License-Identifier: MPL-2.0

// Apart from the sandbox itself, which is only loaded when an extension is installed

type Disposable = { dispose: () => void };

/** The extension runtimes with a live frame, by the id in the contributions' `sandbox` */
export const runningSandboxes = new Map<string, Disposable>();

/** Stop the runtimes that no installed contribution uses any more. */
export function disposeUnusedSandboxes(used: ReadonlySet<string | undefined>): void {
  for (const [id, runtime] of [...runningSandboxes]) {
    if (!used.has(id)) {
      runtime.dispose();
    }
  }
}
