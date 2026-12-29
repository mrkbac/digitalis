// SPDX-License-Identifier: MPL-2.0

import "fake-indexeddb/auto";

import { deleteDB, openDB } from "idb";

import { forgetProfile, getPageSecret, hasProfile, openProfile } from "./profile";

/** Tailscale writes its state hex-encoded */
const hex = (value: string) => Buffer.from(value).toString("hex");

describe("Tailscale browser profile", () => {
  // Close connections even when an assertion fails, or deleteDB blocks.
  const opened: { close(): void }[] = [];
  const requestPageSecret = vi.fn(async () => await getPageSecret());
  const open = async () => {
    const profile = await openProfile(undefined, requestPageSecret);
    opened.push(profile);
    return profile;
  };
  afterEach(async () => {
    vi.restoreAllMocks();
    requestPageSecret.mockClear();
    for (const profile of opened.splice(0)) {
      profile.close();
    }
    await deleteDB("lichtblick-tailscale");
  });

  it("reports a saved identity only once one was written, and not after sign-out", async () => {
    expect(await hasProfile()).toBe(false);
    const profile = await open();
    expect(await hasProfile()).toBe(false);
    profile.storage.setState("profile", "example");
    await profile.flush();
    expect(await hasProfile()).toBe(true);
    await profile.clear();
    expect(await hasProfile()).toBe(false);
  });

  it("restores the most recent device state on reopen and removes it on sign-out", async () => {
    const first = await open();
    first.storage.setState("profile", "first");
    first.storage.setState("machine", "example");
    first.storage.setState("profile", "second");
    await first.flush();
    first.close();

    const reopened = await open();
    expect(reopened.storage.getState("profile")).toBe("second");
    expect(reopened.storage.getState("machine")).toBe("example");
    reopened.storage.setState("profile", "pending");
    await reopened.clear();
    reopened.storage.setState("profile", "late callback");
    reopened.close();

    const fresh = await open();
    expect(fresh.storage.getState("profile")).toBe("");
    expect(fresh.storage.getState("machine")).toBe("");
    fresh.close();
  });

  it("reads the signed-in user from the current Tailscale login profile", async () => {
    const profile = await open();
    expect(profile.userName()).toBeUndefined();
    profile.storage.setState(
      "_profiles",
      hex(
        JSON.stringify({
          aaaa: { Key: "profile-aaaa", UserProfile: { LoginName: "old@example.com" } },
          bbbb: { Key: "profile-bbbb", UserProfile: { LoginName: "zoë@example.com" } },
        })!,
      ),
    );
    expect(profile.userName()).toBeUndefined();
    profile.storage.setState("_current-profile", hex("profile-bbbb"));
    expect(profile.userName()).toBe("zoë@example.com");
    // Tailscale empties the list on sign-out
    profile.storage.setState("_profiles", hex("{}"));
    expect(profile.userName()).toBeUndefined();
    profile.storage.setState("_profiles", "not hex");
    expect(profile.userName()).toBeUndefined();
  });

  it("keeps one identity per server, and signs out of only one", async () => {
    const server = "https://headscale.example.com";
    const tailscale = await open();
    tailscale.storage.setState("machine", "tailscale");
    await tailscale.flush();
    expect(await hasProfile(server)).toBe(false);
    const headscale = await openProfile(server, requestPageSecret);
    opened.push(headscale);
    expect(headscale.storage.getState("machine")).toBe("");
    headscale.storage.setState("machine", "headscale");
    await headscale.flush();
    await headscale.clear();
    expect(await hasProfile(server)).toBe(false);
    expect((await open()).storage.getState("machine")).toBe("tailscale");
  });

  it("keeps persisting writes after one storage write fails", async () => {
    const first = await open();
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(() => {
      throw new Error("quota");
    });
    first.storage.setState("profile", "lost");
    await expect(first.flush()).rejects.toThrow("quota");
    await first.flush(); // retries the failed write
    expect((await open()).storage.getState("profile")).toBe("lost");
    first.storage.setState("profile", "recovered");
    await first.flush();
    first.close();
    expect((await open()).storage.getState("profile")).toBe("recovered");
  });

  it("can forget an unreadable device identity without decrypting it", async () => {
    const first = await open();
    first.storage.setState("machine", "example");
    await first.flush();
    first.close();
    const db = await openDB("lichtblick-tailscale");
    await db.delete("keys", "device");
    db.close();
    await expect(open()).rejects.toThrow();
    await forgetProfile();
    const fresh = await open();
    expect(fresh.storage.getState("machine")).toBe("");
    fresh.close();
  });

  describe("where a shared worker can't store a key (Safari)", () => {
    /** A page can, and does so while the worker waits for its secret. */
    function refuseWorkerKeys() {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its store below
      const { put } = IDBObjectStore.prototype;
      vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
        this: IDBObjectStore,
        value: unknown,
        key?: IDBValidKey,
      ) {
        if (value instanceof CryptoKey && value.algorithm.name === "AES-GCM") {
          throw new DOMException("The object can not be cloned.", "DataCloneError");
        }
        return put.call(this, value, key);
      });
    }

    it("restores the identity with the page's secret, and removes both on sign-out", async () => {
      refuseWorkerKeys();
      const first = await open();
      first.storage.setState("machine", "example");
      await first.flush();
      first.close();
      const reopened = await open();
      expect(reopened.storage.getState("machine")).toBe("example");
      expect(requestPageSecret).toHaveBeenCalledTimes(2);
      await reopened.clear();
      const db = await openDB("lichtblick-tailscale");
      opened.push(db);
      expect(await db.count("keys")).toBe(0);
      expect(await db.count("profiles")).toBe(0);
    });

    it("still opens that identity once the browser can store keys in workers", async () => {
      refuseWorkerKeys();
      const first = await open();
      first.storage.setState("machine", "example");
      await first.flush();
      vi.restoreAllMocks();
      expect((await open()).storage.getState("machine")).toBe("example");
    });

    it("gives every page the same secret, which only a key that can't be read out can make", async () => {
      const [a, b] = await Promise.all([getPageSecret(), getPageSecret()]);
      expect(new Uint8Array(a)).toEqual(new Uint8Array(b));
      expect(a.byteLength).toBe(32);
      const db = await openDB("lichtblick-tailscale");
      opened.push(db);
      const keys = (await db.getAll("keys")) as CryptoKey[];
      expect(keys.map(({ extractable }) => extractable)).toEqual([false]);
    });
  });

  it("doesn't ask a page for anything where the worker stores its key", async () => {
    const first = await open();
    first.storage.setState("machine", "example");
    await first.flush();
    await open();
    expect(requestPageSecret).not.toHaveBeenCalled();
  });

  it("doesn't turn to the page when storing the key fails for another reason", async () => {
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await expect(open()).rejects.toThrow("full");
    expect(requestPageSecret).not.toHaveBeenCalled();
  });
});
