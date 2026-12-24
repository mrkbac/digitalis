// SPDX-License-Identifier: MPL-2.0

import { findInstalledExtension } from "./extensionMarketplace";

describe("findInstalledExtension", () => {
  const local = { id: "acme.my-panel", namespace: "local" };
  const org = { id: "acme.my-panel", namespace: "org" };

  it("looks in the local namespace when the entry has none", () => {
    expect(findInstalledExtension([org, local], { id: "acme.my-panel" })).toBe(local);
  });

  it("only matches the namespace of the entry", () => {
    expect(findInstalledExtension([local, org], { id: "acme.my-panel", namespace: "org" })).toBe(
      org,
    );
    expect(findInstalledExtension([org], { id: "acme.my-panel" })).toBeUndefined();
  });

  it("finds nothing before the installed extensions are known", () => {
    expect(findInstalledExtension(undefined, { id: "acme.my-panel" })).toBeUndefined();
  });
});
